from pathlib import Path
import unittest

import deploy_pickup_parcels as plan


class PickupParcelsRelease(unittest.TestCase):
    def test_only_exact_reviewed_pair(self):
        args = dict(repo=Path(__file__).resolve().parents[1], requested=plan.PANEL,
                    active=plan.BASE, commit=plan.PANEL, guarded=plan.DELTA,
                    pending=[plan.NAME], contract=plan.CONTRACT, floor=plan.FLOOR)
        plan.check_release(**args)
        plan.check_release(**{**args, 'pending': []})
        for key, value in [('active', plan.PANEL), ('commit', plan.BASE), ('requested', plan.BASE),
                           ('guarded', plan.DELTA | {'Caddyfile'}), ('pending', [plan.NAME, 'other']),
                           ('floor', plan.BASE), ('floor', plan.PANEL), ('contract', 'unknown')]:
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                plan.check_release(**{**args, key: value})

    def test_backup_failure_stops_before_migration(self):
        with self.assertRaisesRegex(RuntimeError, 'backup'):
            plan.expand(None, None, None, None, {}, None, {}, [plan.NAME], None, 1)

    def test_late_failure_cannot_restore_legacy_writers(self):
        from unittest.mock import Mock
        from deploy_rolling import RollingBridge
        bridge = RollingBridge(None, None, None, None, plan.BASE, '')
        bridge.original = {'route': 'current'}
        bridge.forward_only = True
        bridge.on_bridge = True
        bridge.reload = Mock()
        bridge.verify = Mock(side_effect=[None, RuntimeError('lost response')])
        with self.assertRaisesRegex(RuntimeError, 'lost response'):
            bridge.restore(plan.PANEL)
        self.assertTrue(bridge.exposed and bridge.on_bridge)
        bridge.reload.assert_called_once_with(bridge.original)
