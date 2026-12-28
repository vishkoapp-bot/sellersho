"""One reviewed expand-only release. Ordinary rolling releases cannot run DDL."""
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile

from deploy_migration_stage import prepare_migrator
from migration_history import classify_history

BASE = '188f0d8db1e29c52da46ffff46e2c4e74dd5f14b'
PANEL = '873bb0d00995fdf346b50a819ee2b6abdf83f429'
TREE = 'a5feb9adb8c637aea4cc3241af7465f3f911e7e4'
CONTRACT = 'a2d0d8aa8681e5bde9617acbf140f2b2e8eb8c3596ecef6a553cf30dd6633df6'
NAME = '202612260001_store_link_shares.up.sql'
SHA = '87b9efc5c6186db1ad5cf313e2a834af9e1f5d18e93ed49a8d8a4e136f415330'
DELTA = {'backend/migrations/' + name for name in (
    NAME, NAME.replace('.up.', '.down.'), 'classification.json', 'MIGRATION_CLASSIFICATION.md')}
# On retry a successful expansion may already be present. Check the actual
# columns, primary key, FK target and delete rule, not just the ledger.
SCHEMA = """SELECT count(*) FROM pg_class t
WHERE t.oid=to_regclass('public.store_link_shares') AND t.relkind='r'
AND (SELECT count(*) FROM pg_attribute WHERE attrelid=t.oid AND attnum>0 AND NOT attisdropped)=2
AND EXISTS (SELECT FROM pg_attribute WHERE attrelid=t.oid AND attnum=1
            AND attname='store_id' AND atttypid='varchar'::regtype AND atttypmod=54 AND attnotnull)
AND EXISTS (SELECT FROM pg_attribute WHERE attrelid=t.oid AND attnum=2
            AND attname='shared_at' AND atttypid='timestamptz'::regtype AND attnotnull AND atthasdef)
AND EXISTS (SELECT FROM pg_attrdef WHERE adrelid=t.oid AND adnum=2 AND pg_get_expr(adbin,adrelid)='now()')
AND EXISTS (SELECT FROM pg_constraint WHERE conrelid=t.oid AND contype='p' AND conkey='{1}')
AND EXISTS (SELECT FROM pg_constraint WHERE conrelid=t.oid AND contype='f' AND convalidated
            AND conkey='{1}' AND confrelid='public.stores'::regclass AND confdeltype='c'
            AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.stores'::regclass AND attname='id')])"""


def require(ok, reason):
    if not ok:
        raise RuntimeError('Store-link plan blocked: ' + reason)


def check_release(repo, requested, active, commit, guarded, pending, contract, floor):
    def git(*args):
        return subprocess.check_output(['git', '-C', str(repo), *args], text=True).strip()

    require(len(commit) == 40 and requested == commit and active == BASE, 'unreviewed release pair')
    require(contract == CONTRACT and guarded == DELTA, 'contract or infrastructure drift')
    require(pending in ([NAME], []), 'unexpected migration')
    require(git('rev-parse', commit + ':backend/migrations') == TREE, 'migration tree changed')
    git('merge-base', '--is-ancestor', PANEL, commit)
    git('merge-base', '--is-ancestor', floor, active)
    allowed = {'deploy.ps1', 'scripts/deploy_remote.py', 'scripts/deploy_rolling.py',
               'scripts/deploy_store_link.py', 'scripts/test_deploy_store_link.py',
               'scripts/rehearse_store_link.py', 'docs/operations/rolling-release.md',
               'scripts/test_deploy_metrics_ports.py', 'scripts/test_deploy_server_build.py',
               'scripts/test_deploy_remote_precheck.py',
               'backend/internal/repository/order_payment_concurrency_test.go'}
    require(set(git('diff', '--name-only', PANEL, commit).splitlines()) <= allowed,
            'application or deployment inputs changed')


def digest(path):
    return hashlib.sha256(path.read_bytes().replace(b'\r\n', b'\n')).hexdigest()


def check_history(files, live, history, aliases, pending, scalar, *,
                  NAME=NAME, SHA=SHA, SCHEMA=SCHEMA,
                  precondition="SELECT to_regclass('public.store_link_shares') IS NULL"):
    require(pending in ([NAME], []), 'unexpected pending SQL')
    canonical = {p.name: digest(p) for p in files.glob('*.up.sql')}
    require(canonical.get(NAME) == SHA, 'unreviewed SQL')
    require(classify_history(history, canonical, aliases)[0] == pending, 'history changed')
    for name, checksum in history.items():
        require(checksum == canonical.get(aliases.get(name, name)), 'checksum drift: ' + name)
    actual = {p.name: digest(p) for p in live.glob('*.up.sql')}
    require(actual == {n: h for n, h in canonical.items() if n not in pending},
            'persistent migrations differ from history')
    if pending:
        require(scalar(precondition) == 't',
                'unrecorded relation or unexpected schema')
    else:
        require(scalar(SCHEMA) == '1', 'schema mismatch')


def expand(run, backend, release, live, before, read, aliases, pending, scalar, backup_status, *,
           NAME=NAME, SHA=SHA, check_history=check_history):
    """Use the canonical runner and its advisory lock. Never adopt or undo."""
    require(backup_status == 0, 'backup or offsite signal incomplete')
    files = release / 'backend/migrations'
    require(read() == before, 'history changed during backup')
    check_history(files, live, before, aliases, pending, scalar)
    if not pending:
        return
    # Old and new servers must see the exact same persistent set on restart.
    # Publish with a no-replace link. Never truncate a live migration.
    dest = live / NAME
    # Keep pending SQL away from auto-migrating old servers until committed.
    stage = '/tmp/store-link-' + os.urandom(12).hex()
    binary = stage + '/migrate'
    run('docker', 'exec', backend, 'mkdir', '-m', '0700', stage)
    try:
        run('docker', 'cp', str(release / 'backend/bin/migrate-linux'), backend + ':' + binary)
        run('docker', 'cp', str(files), backend + ':' + stage + '/migrations')
        prepare_migrator(run, backend, binary)
        with tempfile.NamedTemporaryFile(dir=live, delete=False) as f:
            tmp = Path(f.name)
            f.write((files / NAME).read_bytes())
            f.flush()
            os.fsync(f.fileno())
        try:
            require(digest(tmp) == SHA, 'staged migration changed')
            tmp.chmod(0o644)
            # Fail before DDL on a filesystem without no-replace links.
            probe = tmp.with_suffix('.probe')
            os.link(tmp, probe)
            probe.unlink()
            try:
                run('docker', 'exec', backend, binary, '-dir', stage + '/migrations',
                    '-lock-timeout', '2s', '-migration-lock-timeout', '100ms',
                    '-statement-timeout', '3s', '-timeout', '15s')
            except Exception:
                # A transport error may arrive after PostgreSQL committed.
                if read().get(NAME) == SHA:
                    os.link(tmp, dest)
                raise
            os.link(tmp, dest)
            if os.name == 'posix':
                fd = os.open(live, os.O_RDONLY | os.O_DIRECTORY)
                try:
                    os.fsync(fd)
                finally:
                    os.close(fd)
        finally:
            tmp.unlink()
        after = read()
        require(after == {**before, NAME: SHA}, 'unexpected applied delta')
        check_history(files, live, after, aliases, [], scalar)
    finally:
        run('docker', 'exec', backend, 'rm', '-rf', stage)
