from pathlib import Path
import unittest

import deploy_warehouse_tapin as plan


class WarehouseTapinRelease(unittest.TestCase):
    def test_only_exact_reviewed_pair(self):
        args = dict(repo=Path(__file__).resolve().parents[1], requested=plan.PANEL,
                    active=plan.BASE, commit=plan.PANEL, guarded=plan.DELTA,
                    pending=[plan.NAME], contract=plan.CONTRACT, floor=plan.BASE)
        plan.check_release(**args)
        plan.check_release(**{**args, 'pending': []})
        for key, value in [('active', plan.PANEL), ('commit', plan.BASE), ('requested', plan.BASE),
                           ('guarded', plan.DELTA | {'Caddyfile'}), ('pending', [plan.NAME, 'other']),
                           ('contract', 'unknown')]:
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                plan.check_release(**{**args, key: value})

    def test_backup_failure_stops_before_migration(self):
        with self.assertRaisesRegex(RuntimeError, 'backup'):
            plan.expand(None, None, None, None, {}, None, {}, [plan.NAME], None, 1)
