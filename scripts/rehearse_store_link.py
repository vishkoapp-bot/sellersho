"""Offline rehearsal with disposable data. No SSH, exposed ports or production mounts."""
from concurrent.futures import ThreadPoolExecutor
import io
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess as sp
import sys
import tempfile
import threading
import time
import zipfile

import deploy_rolling as rolling
warehouse = '--warehouse-tapin' in sys.argv
pickups = '--pickup-parcels' in sys.argv
catalog = '--catalog-topics' in sys.argv
prices = '--supplier-prices' in sys.argv
if prices:
    import deploy_supplier_prices as plan
    sys.argv.remove('--supplier-prices')
elif catalog:
    import deploy_catalog_topics as plan
    sys.argv.remove('--catalog-topics')
elif pickups:
    import deploy_pickup_parcels as plan
    sys.argv.remove('--pickup-parcels')
elif warehouse:
    import deploy_warehouse_tapin as plan
    sys.argv.remove('--warehouse-tapin')
elif '--amendments' in sys.argv:
    import deploy_amendments as plan
    sys.argv.remove('--amendments')
else:
    import deploy_store_link as plan

amendments = plan.__name__ == 'deploy_amendments'
from release.make_manifest import compute_last_compatible

ROOT = Path(__file__).resolve().parents[1]
NGINX = 'nginx@sha256:df221db836e1754089190208cee7eeda94f233197056426eda74a43ab1abeac2'
FIXTURE = 'sellersho-roll-app:17bf7bc0d4fa'
FINGERPRINT = """CREATE TEMP TABLE dig(t text, n bigint, hash text);
DO $$ DECLARE r record; BEGIN FOR r IN SELECT tablename FROM pg_tables
WHERE schemaname='public' AND tablename NOT IN ('schema_migrations','store_link_shares') LOOP
EXECUTE format('INSERT INTO dig SELECT %L, count(*), md5(string_agg(md5(row_to_json(t)::text),
'''' ORDER BY md5(row_to_json(t)::text))) FROM public.%I t',r.tablename,r.tablename);
END LOOP; END $$;SELECT * FROM dig ORDER BY 1;"""


def run(*args, capture=True, data=None):
    result = sp.run(args, capture_output=True, text=True, timeout=150, input=data)
    if result.returncode:
        raise sp.CalledProcessError(result.returncode, args[:3], stderr=result.stderr)
    return result.stdout.strip()


def eventually(check, timeout=45):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if check():
                return
        except (sp.CalledProcessError, ValueError):
            pass
        time.sleep(.35)
    raise RuntimeError('Timed out waiting for isolated service')


class PrivateBridge(rolling.RollingBridge):
    inflight = ()

    def reload(self, config):
        super().reload(config)
        assert all(not p.done() for p in self.inflight)

    def probe(self, hostname, port, path, *, edge=False):
        return super().probe('127.0.0.1' if edge else hostname, 80 if edge else port, path)


def exercise(d, binaries):
    global FINGERPRINT
    if amendments or warehouse or pickups or catalog or prices:
        FINGERPRINT = FINGERPRINT.replace(",'store_link_shares'", "")
    if prices:
        FINGERPRINT = FINGERPRINT.replace("'schema_migrations'",
            "'schema_migrations','supplier_price_events','supplier_price_windows'")
    if catalog:
        FINGERPRINT = FINGERPRINT.replace("'schema_migrations'",
            "'schema_migrations','catalog_topic_history','niche_category_roots','supplier_brand_requests','niches','product_niches'")
    if pickups:
        FINGERPRINT = FINGERPRINT.replace("row_to_json(t)::text",
            "(CASE WHEN %L = ''supplier_shipments'' THEN to_jsonb(t) - ''supplier_warehouse_id'' - ''shipping_fare'' - ''split_from_shipment_id'' ELSE to_jsonb(t) END)::text"
        ).replace("r.tablename,r.tablename);", "r.tablename,r.tablename,r.tablename,r.tablename);")
    if warehouse:
        # Compare every original field even though the row type grows.
        FINGERPRINT = FINGERPRINT.replace("row_to_json(t)::text",
            "(CASE WHEN %L = ''supplier_warehouses'' THEN to_jsonb(t) - ''tapin_shop_id'' - ''tapin_token_encrypted'' ELSE to_jsonb(t) END)::text"
        ).replace("r.tablename,r.tablename);", "r.tablename,r.tablename,r.tablename,r.tablename);")
    key = 'roll' + secrets.token_hex(7)
    git = lambda *args: run('git', '-C', str(ROOT), *args)
    head = plan.PANEL if amendments or warehouse or pickups or catalog or prices else git('rev-parse', 'HEAD')
    release = d / 'release'
    live = d / 'old/backend/migrations'
    for revision, target in [(plan.BASE, d / 'old'), (head, release)]:
        archive = sp.check_output(['git', '-C', str(ROOT), 'archive', '--format=zip',
                                   revision, 'backend/migrations', 'nginx.conf',
                                   'backend/internal/migrations/legacy-aliases.json'])
        with zipfile.ZipFile(io.BytesIO(archive)) as z:
            z.extractall(target)
    files = release / 'backend/migrations'
    aliases = json.loads((release / 'backend/internal/migrations/legacy-aliases.json').read_text())
    floor = compute_last_compatible(json.loads((files / 'classification.json').read_text()), ROOT, head)
    guarded = set(git('diff', '--name-only', plan.BASE, head, '--', 'backend/migrations',
                      'backend/Dockerfile', 'backend/catalogphoto', 'Caddyfile', 'nginx.conf',
                      'docker-compose*.yml', 'ops/observability').splitlines())
    plan.check_release(ROOT, head, plan.BASE, head, guarded, [plan.NAME], plan.CONTRACT, floor)
    (release / 'backend/bin').mkdir()
    shutil.copyfile(binaries / 'migrate-linux', release / 'backend/bin/migrate-linux')
    print('Release pair', plan.BASE, head, 'floor', floor[:12], flush=True)
    env = dict(APP_ENV='test', PAYMENT_GATEWAY_MODE='mock', JWT_SECRET=secrets.token_hex(32),
               TRACKING_WEBHOOK_SECRET=secrets.token_hex(32), REDIS_URL='redis://redis:6379/0',
               DATABASE_URL='postgres://drup_admin@pg:5432/drup_db?sslmode=disable',
               MIGRATIONS_DIR='/app/migrations', PORT='8080', ENABLE_NETWORK_VOLUME_INCENTIVE='false',
               PLATFORM_DOMAINS='example.test')
    os.environ.update(env)
    services = dict(pg=dict(image='postgres:16-alpine', tmpfs=['/var/lib/postgresql/data'],
                            environment=dict(POSTGRES_HOST_AUTH_METHOD='trust',
                                             POSTGRES_USER='drup_admin', POSTGRES_DB='drup_db')),
                    redis=dict(image='redis:7-alpine'),
                    edge=dict(image='caddy:2-alpine', command=['caddy', 'run', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile']))
    for n in ('fake-gateway', 'orders', 'spare-orders', 'failed'):
        services[n] = dict(image=FIXTURE, command=['python', '/app/server'] +
                           (['--gateway'] if n == 'fake-gateway' else []),
                           environment=dict(PGHOST='pg', PGDATABASE='flows', PGUSER='drup_admin',
                                            RELEASE_COMMIT=n, READY='0' if n == 'failed' else '1'))

    def backend(ver):
        return dict(image='alpine:latest', working_dir='/app', environment=list(env),
                    command=['sh', '-ec', 'cp /mnt/app /app/server; chmod +x /app/server; exec /app/server'],
                    volumes=[(binaries / (ver + '-app')).as_posix() + ':/mnt/app:ro',
                             live.as_posix() + ':/app/migrations:ro', 'uploads:/app/static'])

    for ui, api, fake in [('frontend', 'backend', 'orders'), ('spare-ui', 'spare', 'spare-orders')]:
        services[api] = backend('old')
        conf = (release / 'nginx.conf').read_text(encoding='utf8').replace('http://backend:8080', 'http://' + api + ':8080')
        # Optional local iteration only. Final rehearsal uses stock nginx idle timers.
        if os.environ.get('REHEARSAL_SHORT_IDLE') == '1':
            conf = conf.replace('    listen 80;', '    listen 80;\n    keepalive_timeout 2s;')
        hooks = '\n'.join('    location = /api/' + route + ' { proxy_pass http://' + fake + ':8080; }'
                          for route in ('signup', 'checkout', 'payment/callback', 'counts'))
        if catalog and ui == 'spare-ui':
            conf = plan.guard(conf)
        path = d / (ui + '.conf')
        path.write_text(conf.replace('    location /api/ {', hooks + '\n    location /api/ {'), encoding='utf8')
        services[ui] = dict(image=NGINX, volumes=[path.as_posix() + ':/etc/nginx/conf.d/default.conf:ro'])
    spec = d / 'compose.json'

    def compose(*args):
        spec.write_text(json.dumps(dict(services=services, volumes={'uploads': {}},
                                        networks={'default': {'internal': True}})))
        return run('docker', 'compose', '-p', key, '-f', str(spec), *args)

    def up(*names):
        compose('up', '-d', '--pull', 'never', *names)

    def cid(name):
        return compose('ps', '-q', name)

    def scalar(sql, database='drup_db'):
        return run('docker', 'exec', pg, 'psql', '-U', 'drup_admin', '-d', database,
                   '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', sql)

    def history():
        return dict(line.split('|') for line in scalar(
            "SELECT version || '|' || checksum FROM schema_migrations").splitlines())

    def get(host, path='/api/ready'):
        return json.loads(run('docker', 'exec', edge, 'wget', '-T', '8', '-qO-', 'http://' + host + path))

    def post(path, i, delay=0):
        data = dict(request_id=f'r{i}', order_id=f'o{i}', event_id=f'e{i}', user_id=f'u{i}', delay_ms=delay)
        return json.loads(run('docker', 'exec', edge, 'wget', '-T', '18', '-qO-',
                              '--header', 'Content-Type: application/json', '--post-data', json.dumps(data),
                              'http://127.0.0.1/api/' + path))

    def inspect(name):
        networks = run('docker', 'inspect', '--format', '{{json .NetworkSettings.Networks}}',
                       cid(name.removeprefix('drup_')))
        return {'NetworkSettings': {'Networks': json.loads(networks)}}

    def recreate(version):
        services['backend'] = backend(version)
        compose('up', '-d', '--pull', 'never', '--force-recreate', 'backend')
        eventually(lambda: get('backend:8080')['status'] == 'ok')
        compose('up', '-d', '--pull', 'never', '--force-recreate', 'frontend')
        eventually(lambda: get('frontend')['status'] == 'ok')
        run(sys.executable, str(ROOT / 'scripts/release/write_path_probe.py'),
            '--docker-container', pg, '--expect', 'current')

    def handoff(i, action, source, expected):
        requests = [('signup', i), ('checkout', i), ('payment/callback', i - 1)]
        with ThreadPoolExecutor(4) as pool:
            pending = [pool.submit(post, path, j, 6500) for path, j in requests]
            time.sleep(1.25)
            bridge.inflight = pending
            action()
            bridge.inflight = []
            assert all(p.done() and p.result()['release'] == source for p in pending)
        bridge.verify(expected)
        for path, j in requests:
            post(path, j)
        assert get('127.0.0.1', '/api/counts')['counts'] == f'{i}:{i+1}:{i}:{i+1}:{i}'
        print('Handoff', i, 'drained signup, checkout and callback, checked retries', flush=True)

    stop = threading.Event()
    readings = []

    def monitor():
        while not stop.wait(.3):
            try:
                readings.append(get('127.0.0.1', '/api/version')['commit'])
            except Exception:
                readings.append('unavailable')

    watchdog = threading.Thread(target=monitor)
    try:
        up('pg', 'redis', 'edge')
        edge, pg, redis = cid('edge'), cid('pg'), cid('redis')
        eventually(lambda: run('docker', 'exec', pg, 'pg_isready', '-h', '127.0.0.1',
                               '-U', 'drup_admin', '-d', 'drup_db'))
        scalar('CREATE DATABASE flows')
        up('fake-gateway', 'backend')
        eventually(lambda: get('fake-gateway:8082')['status'] == 'ok')
        eventually(lambda: get('backend:8080')['status'] == 'ok')
        up('orders', 'spare-orders', 'failed', 'spare')
        eventually(lambda: get('spare:8080')['status'] == 'ok')
        up('frontend', 'spare-ui')
        eventually(lambda: get('frontend')['status'] == 'ok')
        bridge = PrivateBridge(run, inspect, d, edge, plan.BASE, 'example.test')
        bridge.network = key + '_default'
        bridge.contract = plan.CONTRACT
        bridge.forward_only = pickups or catalog or prices
        if catalog or prices:
            bridge.release_contracts = {plan.BASE: plan.BASE_CONTRACT, head: plan.CONTRACT}
        bridge.frontend, bridge.backend = 'spare-ui', 'spare'
        bridge.original = json.loads(run('docker', 'exec', '-i', edge, 'caddy', 'adapt',
                                         '--adapter', 'caddyfile', '--config', '-',
                                         data=':80 {\n reverse_proxy /internal/* backend:8080\n reverse_proxy frontend:80\n}\n'))
        bridge.temporary = rolling.redirected_edge(bridge.original, bridge.frontend, bridge.backend)
        bridge.reload(bridge.original)
        bridge.verify(plan.BASE)
        bridge.wait_ready()
        assert run('docker', 'exec', redis, 'redis-cli', 'SET', 'session', 'kept') == 'OK'
        run('docker', 'exec', cid('backend'), 'sh', '-c', 'echo kept > /app/static/marker')
        watchdog.start()
        post('checkout', 0)
        if warehouse:
            assert scalar("""INSERT INTO supplier_warehouses(id,supplier_id,name,province_name,city_name)
                SELECT 'wh-rehearse',id,'fixture','test','test' FROM suppliers ORDER BY id LIMIT 1 RETURNING id""") == 'wh-rehearse'
        if catalog:
            scalar("""INSERT INTO categories(id,title,slug,is_active,icon_name) VALUES ('cat-rehearsal','test','test-topic',true,'test');
                INSERT INTO products(id,title,slug,category_slug,original_price,supplier_base_cost,platform_margin,image_url)
                VALUES('synth-topic','test','synth-topic','test-topic',100,100,0,'')""")
        initial = history()
        def fingerprint(database='drup_db', snapshot=''):
            prefix = (f"BEGIN ISOLATION LEVEL REPEATABLE READ; SET TRANSACTION SNAPSHOT '{snapshot}';"
                      if snapshot else '')
            return dict(row.split('|', 1) for row in scalar(prefix + FINGERPRINT, database).splitlines())

        def compare(other):
            changed = [n for n in set(before) | set(other) if before.get(n) != other.get(n)]
            print('Table changes:', changed, flush=True)
            return changed

        # Compare the same MVCC snapshot even while the real job scheduler writes.
        with sp.Popen(['docker', 'exec', '-i', pg, 'psql', '-U', 'drup_admin', '-d', 'drup_db', '-XAtq'],
                      text=True, stdin=sp.PIPE, stdout=sp.PIPE) as session:
            session.stdin.write('BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT pg_export_snapshot();\n')
            session.stdin.flush()
            snapshot = session.stdout.readline().strip()
            assert re.fullmatch('[0-9A-F-]+', snapshot)
            before = fingerprint(snapshot=snapshot)
            run('docker', 'exec', pg, 'pg_dump', '-U', 'drup_admin', '--snapshot', snapshot,
                '-Fc', '-f', '/tmp/test.dump', 'drup_db')
            session.stdin.close()
        scalar('CREATE DATABASE restored')
        run('docker', 'exec', pg, 'pg_restore', '-U', 'drup_admin', '--exit-on-error',
            '-d', 'restored', '/tmp/test.dump')
        assert before and not compare(fingerprint('restored'))
        assert plan.digest(files / plan.NAME) == plan.SHA
        scalar((files / plan.NAME).read_text(encoding='utf8'), 'restored')
        assert scalar(plan.SCHEMA, 'restored') == '1'
        # Statement triggers invalidate the public catalog on niche writes.
        if catalog:
            assert compare(fingerprint('restored')) == ['public_catalog_generations']
        else:
            assert not compare(fingerprint('restored'))
        print('Restored backup verified', len(before), 'existing tables', flush=True)

        def expand(pending):
            plan.expand(run, cid('backend'), release, live, history(), history, aliases, pending, scalar, 0)

        def check_guard(paused):
            result = run('docker', 'exec', edge, 'sh', '-c',
                "wget -S -O- --post-data='{}' http://127.0.0.1/api/v1/supplier/products/propose 2>&1 || true")
            assert ('503' in result) == paused
            assert 'HTTP/' in result

        if catalog:
            assert scalar(plan.COVERAGE, 'restored') == 't'
            check_guard(False)
            handoff(1, bridge.switch, 'orders', plan.BASE)
            check_guard(True)
        locked = 'supplier_shipments' if pickups else 'supplier_warehouses' if warehouse else ('pending_approvals' if amendments or catalog else 'stores')
        block = f'LOCK TABLE {locked} IN ROW EXCLUSIVE MODE'
        held = f"relation='{locked}'::regclass AND mode='RowExclusiveLock'"
        if prices:
            # New tables do not lock existing product rows. Exercise contention
            # on the canonical migration runner's singleton lock instead.
            key_id = 0x53454c4c45524d
            block = f'SELECT pg_advisory_xact_lock({key_id})'
            held = f"locktype='advisory' AND classid={key_id >> 32} AND objid={key_id & 0xffffffff}"
        client = ['docker', 'exec', '-i', pg, 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
                  '-U', 'drup_admin', '-d', 'drup_db']
        # Hold the lock until the migrator actually exits. Windows file staging
        # can consume a fixed sleep before the runner even starts.
        with sp.Popen(client, stdin=sp.PIPE, stdout=sp.DEVNULL, stderr=sp.DEVNULL, text=True) as lock:
            lock.stdin.write(f"BEGIN; SET LOCAL idle_in_transaction_session_timeout='100s'; {block};\n")
            lock.stdin.flush()
            eventually(lambda: scalar(f"SELECT count(*) FROM pg_locks WHERE {held} AND granted") == '1', 8)
            try:
                expand([plan.NAME])
            except sp.CalledProcessError as exc:
                message = exc.stderr.lower()
                expected = ('singleton lock' in message and ('timeout' in message or
                            'deadline exceeded' in message)) if prices else 'lock timeout' in message
                assert expected and lock.poll() is None
            else:
                raise AssertionError('migration was not blocked by writer')
            lock.stdin.write("ROLLBACK;\n")
            lock.stdin.close()
        assert initial == history() and not (live / plan.NAME).exists()
        assert scalar(plan.BEFORE if amendments or warehouse or pickups or catalog or prices else "SELECT to_regclass('public.store_link_shares') IS NULL") == 't'
        bridge.verify(plan.BASE)
        assert lock.wait(timeout=12) == 0
        print('Contended DDL aborted safely', flush=True)
        expand([plan.NAME])
        expand([])
        assert history() == {**initial, plan.NAME: plan.SHA}
        def check_data():
            current = fingerprint()
            changed = compare(current)
            if catalog:
                assert 'public_catalog_generations' in changed
                changed.remove('public_catalog_generations')
            assert set(changed) <= {'background_job_state', 'observability_alert_state',
                                    'operations_job_runs', 'background_job_outcomes',
                                    'supplier_sla_metrics', 'job_runs'}, changed
            for name in changed:
                assert int(current[name].split('|')[0]) >= int(before[name].split('|')[0])
        check_data()
        print('Expansion and no-op retry verified', flush=True)
        if catalog:
            assert scalar(plan.COVERAGE) == 't'
            check_guard(True)
        else:
            handoff(1, bridge.switch, 'orders', plan.BASE)
        recreate('new')
        try:
            bridge.restore(plan.BASE)
        except RuntimeError as exc:
            assert 'identity mismatch' in str(exc)
        else:
            raise AssertionError('wrong revision admitted')
        bridge.verify(plan.BASE)
        assert rolling.config_snapshot(run, edge) == bridge.temporary
        # Inject a real 503 on the private candidate, leaving version intact.
        frontend = d / 'frontend.conf'
        healthy = frontend.read_text(encoding='utf8')
        frontend.write_text(healthy.replace('    location /api/ {',
            '    location = /api/ready { proxy_pass http://failed:8080; }\n    location /api/ {'), encoding='utf8')
        compose('up', '-d', '--pull', 'never', '--force-recreate', 'frontend')
        eventually(lambda: get('frontend', '/api/version')['commit'] == head)
        try:
            bridge.restore(head)
        except sp.CalledProcessError as exc:
            assert '503' in exc.stderr
        else:
            raise AssertionError('unready candidate admitted')
        assert rolling.config_snapshot(run, edge) == bridge.temporary
        bridge.verify(plan.BASE)
        frontend.write_text(healthy, encoding='utf8')
        compose('up', '-d', '--pull', 'never', '--force-recreate', 'frontend')
        eventually(lambda: get('frontend')['status'] == 'ok')
        print('Rejected wrong revision and offline candidate', flush=True)
        handoff(2, lambda: bridge.restore(head), 'spare-orders', head)
        # A forward-only floor requires the new binary on both pairs for recovery.
        if pickups or catalog or prices:
            assert bridge.exposed
            if catalog:
                check_guard(False)
                (d / 'spare-ui.conf').write_text(healthy.replace('http://backend:', 'http://spare:').replace(
                    'http://orders:', 'http://spare-orders:'), encoding='utf8')
            elif prices:
                assert scalar("SELECT count(*) FROM supplier_price_windows") == '0'
                assert scalar("SELECT count(*) FROM supplier_price_events") == '0'
                scalar("""INSERT INTO supplier_price_windows VALUES ('',30,1000,'synthetic',now());
                          INSERT INTO supplier_price_events(supplier_id,product_id,old_cost,new_cost,
                          base_cost,days,cap_bps,applied_at) VALUES ('test','test',100,106,100,30,1000,now())""")
            else:
                assert scalar(plan.UNASSIGNED) == 't'
            services['spare'] = backend('new')
            for service in ('spare', 'spare-ui'):
                compose('up', '-d', '--pull', 'never', '--force-recreate', service)
                eventually(lambda: get('spare:8080' if service=='spare' else service)['status']=='ok')
            bridge.revision = head
            bridge.wait_ready()
            share = head
        elif warehouse:
            assert scalar("SELECT count(*) FROM supplier_warehouses WHERE tapin_shop_id IS NOT NULL OR tapin_token_encrypted IS NOT NULL") == '0'
            share = scalar("""UPDATE supplier_warehouses SET tapin_shop_id='fixture-shop',
                tapin_token_encrypted='synthetic-marker' WHERE id='wh-rehearse' RETURNING id""")
        elif amendments:
            share = scalar("""INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by)
                VALUES('test-edit','product_amendment','test','test','{}','test') RETURNING id""")
            before['pending_approvals'] = fingerprint()['pending_approvals']
        else:
            share = scalar("""INSERT INTO store_link_shares(store_id)
                          SELECT id FROM stores ORDER BY id LIMIT 1 RETURNING store_id""")
        assert share
        recovery = head if pickups or catalog or prices else plan.BASE
        handoff(3, bridge.switch, 'orders', recovery)
        recreate('new' if pickups or catalog or prices else 'old')
        handoff(4, lambda: bridge.restore(recovery), 'spare-orders', recovery)
        post('payment/callback', 4)
        post('payment/callback', 4)
        assert get('127.0.0.1', '/api/counts')['counts'] == '4:5:5:5:5'
        assert scalar("""SELECT count(*) FROM checkout_requests c JOIN provider_calls p USING(request_id)
            JOIN payment_events e USING(order_id) WHERE c.paid AND c.provider_token=p.token""", 'flows') == '5'
        assert run('docker', 'exec', redis, 'redis-cli', 'GET', 'session') == 'kept'
        assert run('docker', 'exec', cid('backend'), 'cat', '/app/static/marker') == 'kept'
        assert history() == {**initial, plan.NAME: plan.SHA}
        assert scalar(plan.SCHEMA) == '1'
        if catalog:
            check_guard(False)
            assert scalar(plan.COVERAGE) == 't'
            assert scalar("SELECT count(*) FROM product_niches WHERE product_id='synth-topic'") == '1'
        elif prices:
            assert scalar("SELECT count(*) FROM supplier_price_windows WHERE days=30 AND cap_bps=1000") == '1'
            assert scalar("SELECT count(*) FROM supplier_price_events WHERE new_cost=106 AND applied_at IS NOT NULL") == '1'
        elif pickups:
            assert scalar(plan.UNASSIGNED) == 't'
        elif warehouse:
            assert scalar("""SELECT id FROM supplier_warehouses WHERE tapin_shop_id='fixture-shop'
                          AND tapin_token_encrypted='synthetic-marker'""") == share
        else:
            assert scalar("SELECT id FROM pending_approvals WHERE id='test-edit' AND status='pending'"
                          if amendments else 'SELECT store_id FROM store_link_shares') == share
        expand([])
        stop.set()
        watchdog.join()
        print('Continuity samples', len(readings), 'failures', readings.count('unavailable'), flush=True)
        assert set(readings) == {head, plan.BASE}
        check_data()
        print('Cold recovery OK, session and upload retained, 4 signups, 5 orders, 5 payments and charges', flush=True)
    finally:
        stop.set()
        if watchdog.is_alive():
            watchdog.join()
        compose('down', '--volumes', '--timeout', '4')
        print('Private Compose stack removed', flush=True)


if __name__ == '__main__':
    if not __debug__ or len(sys.argv) != 2:
        sys.exit('Run without -O and supply the isolated Linux binary directory')
    with tempfile.TemporaryDirectory(prefix='seller-rehearse-') as temp:
        exercise(Path(temp), Path(sys.argv[1]).resolve())
