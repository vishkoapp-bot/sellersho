import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

from deploy_rolling import RollingBridge
import deploy_store_link as plan


ROOT = Path(__file__).resolve().parents[1]


class ReleaseChecks(unittest.TestCase):
    def test_unreviewed_inputs_never_reach_migration(self):
        args = dict(repo=ROOT, requested=plan.PANEL, active=plan.BASE, commit=plan.PANEL,
                    guarded=plan.DELTA, pending=[plan.NAME], contract=plan.CONTRACT, floor=plan.BASE)
        for field, changed in [('requested', 'a' * 40), ('active', 'b' * 40),
                               ('guarded', plan.DELTA | {'nginx.conf'}),
                               ('pending', [plan.NAME, 'other.up.sql']), ('contract', 'different')]:
            with self.subTest(field=field), self.assertRaises(RuntimeError):
                plan.check_release(**{**args, field: changed})

    def test_unreviewed_tree_and_application_refused(self):
        args = (ROOT, plan.PANEL, plan.BASE, plan.PANEL, plan.DELTA, [], plan.CONTRACT, plan.BASE)
        with patch.object(subprocess, 'check_output', return_value='wrong'), self.assertRaises(RuntimeError):
            plan.check_release(*args)
        with patch.object(subprocess, 'check_output', side_effect=[plan.TREE, '', '', 'src/new.ts']), \
                self.assertRaises(RuntimeError):
            plan.check_release(*args)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.release = Path(tmp.name)
        self.files = self.release / 'backend/migrations'
        self.live = self.release / 'live'
        self.files.mkdir(parents=True)
        self.live.mkdir()
        shutil.copyfile(ROOT / 'backend/migrations' / plan.NAME, self.files / plan.NAME)
        self.run_cmd = Mock()

    def apply(self, **kwargs):
        args = dict(run=self.run_cmd, backend='private', release=self.release, live=self.live,
                    before={}, read=lambda: {}, aliases={}, pending=[plan.NAME],
                    scalar=lambda sql: 't', backup_status=0)
        plan.expand(**{**args, **kwargs})

    def test_preconditions_prevent_any_exec(self):
        for override in [dict(backup_status=3), dict(backup_status=1), dict(read=lambda: {'extra': ''}),
                         dict(pending=['other.up.sql']), dict(scalar=lambda sql: 'f')]:
            with self.subTest(override=override), self.assertRaises(RuntimeError):
                self.apply(**override)
        (self.live / 'unexpected.up.sql').write_text('select 1')
        with self.assertRaises(RuntimeError):
            self.apply()
        (self.live / 'unexpected.up.sql').unlink()
        (self.files / plan.NAME).write_text('select 1')
        with self.assertRaises(RuntimeError):
            self.apply()
        self.run_cmd.assert_not_called()

    def test_retry_requires_valid_checksum_and_schema(self):
        shutil.copyfile(self.files / plan.NAME, self.live / plan.NAME)
        for checksum, schema in [('wrong', '1'), (plan.SHA, '0'), (plan.SHA, '1')]:
            ledger = {plan.NAME: checksum}
            args = dict(pending=[], read=lambda: ledger, before=ledger, scalar=lambda sql: schema)
            if checksum == plan.SHA and schema == '1':
                self.apply(**args)
            else:
                with self.assertRaises(RuntimeError):
                    self.apply(**args)
        self.run_cmd.assert_not_called()

    def test_lost_response_after_commit_preserves_restart_file(self):
        def command(*args):
            if '-dir' in args:
                raise ConnectionError('response lost')

        self.run_cmd.side_effect = command
        with self.assertRaises(ConnectionError):
            self.apply(read=Mock(side_effect=[{}, {plan.NAME: plan.SHA}]))
        self.assertEqual(plan.digest(self.live / plan.NAME), plan.SHA)


class BridgeChecks(unittest.TestCase):
    def setUp(self):
        self.bridge = RollingBridge(Mock(), Mock(), ROOT, 'edge', 'previous', 'example.test')
        self.bridge.on_bridge = True
        self.bridge.reload = Mock()
        self.bridge.drain = Mock()
        self.bridge.original = {'target': 'next'}
        self.bridge.temporary = {'target': 'spare'}

    def test_prepare_private_pair_from_active_mounts(self):
        with tempfile.TemporaryDirectory() as folder:
            b = self.bridge
            b.root = Path(folder)
            (b.root / 'nginx.conf').write_text('proxy_pass http://backend:8080;')
            config = {'apps': {'http': {'routes': [{'dial': 'frontend:80'}, {'dial': 'backend:8080'}]}}}
            limits = dict(Memory=128 * 1024**2, NanoCpus=500000000, PidsLimit=100)
            mounts = {'drup_backend': ['/app/server', '/app/migrations', '/app/static', '/app/catalog-originals'],
                      'drup_frontend': ['/usr/share/nginx/html', '/etc/nginx/conf.d/default.conf', '/var/log/nginx']}

            def inspect(name):
                return dict(Config=dict(Env=['APP_ENV=test'], Cmd=['server']), Image='active-image',
                            NetworkSettings=dict(Networks={'private': {}}), HostConfig=limits,
                            Mounts=[dict(Type='bind', Source='/live' + path, Destination=path,
                                         RW=path == '/app/static') for path in mounts.get(name, [])])

            b.inspect = inspect
            b.on_bridge = False
            b.run.return_value = '[{"EnableIPv6": false}]'
            b.wait_ready = Mock()
            with patch('deploy_rolling.config_snapshot', return_value=config), \
                    patch.object(Path, 'read_text', return_value='MemAvailable: 1 kB'):
                with self.assertRaisesRegex(RuntimeError, 'memory headroom'):
                    b.prepare()
                self.assertEqual(b.created, [])
            with patch('deploy_rolling.config_snapshot', return_value=config), \
                    patch.object(Path, 'read_text', return_value='MemAvailable: 1048576 kB\nproxy_pass http://backend:8080;'), \
                    patch('deploy_rolling.shutil.disk_usage') as usage:
                usage.return_value.free = 3 * 1024**3
                b.prepare()
            self.assertEqual(b.created, [b.backend, b.frontend])
            self.assertFalse((b.stage / 'backend.env').exists())
            self.assertIn(b.backend, (b.stage / 'nginx.conf').read_text())
            calls = [c.args for c in b.run.call_args_list if c.args[1] == 'run']
            self.assertEqual(len(calls), 2)
            self.assertIn('/live/app/static:/app/static', calls[0])
            self.assertIn('/live/app/migrations:/app/migrations:ro', calls[0])
            for args in calls:
                self.assertIn('private', args)
                self.assertNotIn('-p', args)
                self.assertNotIn('--publish', args)
            b.cleanup()
            self.assertFalse(b.stage.exists())

    def test_candidate_must_be_ready_before_reload(self):
        self.bridge.probe = Mock(side_effect=[json.dumps({'commit': 'next'}),
                                              json.dumps({'status': 'ok', 'redis': 'down', 'postgres': 'up'})])
        with self.assertRaises(RuntimeError):
            self.bridge.restore('next')
        self.bridge.reload.assert_not_called()
        self.assertTrue(self.bridge.on_bridge)

    def test_identity_includes_contract(self):
        self.bridge.contract = plan.CONTRACT
        self.bridge.probe = Mock(return_value=json.dumps({'commit': 'next', 'routesHash': 'stale'}))
        with self.assertRaises(RuntimeError):
            self.bridge.restore('next')
        self.bridge.reload.assert_not_called()

    def test_recovery_drains_accepted_candidate_traffic(self):
        self.bridge.verify = Mock(side_effect=[None, RuntimeError('edge'), None])
        with self.assertRaises(RuntimeError):
            self.bridge.restore('next')
        self.bridge.reload.assert_called_with(self.bridge.temporary)
        self.bridge.drain.assert_called_once_with('drup_frontend', 'drup_backend')
        self.assertTrue(self.bridge.on_bridge)
        self.assertFalse(self.bridge.unsafe)

    def test_uncertain_drain_keeps_both_upstreams(self):
        self.bridge.verify = Mock(side_effect=[None, RuntimeError('edge'), None])
        self.bridge.drain.side_effect = RuntimeError('timeout')
        with self.assertRaises(RuntimeError):
            self.bridge.restore('next')
        self.assertTrue(self.bridge.unsafe)
        self.bridge.created = ['spare']
        self.bridge.cleanup()
        self.bridge.run.assert_not_called()
