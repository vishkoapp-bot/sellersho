"""Regression tests for the local migration-classification release gate.

The release tooling must work from both a Git archive (LF bytes) and a
Windows checkout (where migration files can be CRLF).  The classification
documentation is UTF-8 Persian text and must not be decoded with the active
Windows ANSI code page.
"""

import shutil
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from validate_release import Failures, check_classification  # noqa: E402


class ClassificationEncodingRegression(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="sellersho-classification-"))
        self.migrations = self.tmp / "migrations"
        shutil.copytree(ROOT / "backend/migrations", self.migrations)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_utf8_document_and_crlf_checkout_are_accepted(self):
        # A Windows checkout may expose a migration with CRLF while the
        # committed classification hash is based on canonical LF bytes.
        migration = next(self.migrations.glob("*.up.sql"))
        migration.write_bytes(
            migration.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        )

        failures = Failures()
        check_classification(self.migrations, failures)
        self.assertEqual(failures.items, [])


if __name__ == "__main__":
    unittest.main()
