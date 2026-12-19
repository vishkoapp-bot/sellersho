"""Regression coverage for Windows releases targeting Alpine."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from package_local import package
from check_runtime import verify


class ReleaseRuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.stage = self.root / "stage"
        self.source = self.root / "source.tar"
        self.out = self.root / "artifact.tar.gz"
        self.sha = "c" * 40
        self.executable = self.stage / "backend/bin/server-linux"
        self.executable.parent.mkdir(parents=True)
        self.executable.write_bytes(b"fixture")
        self.executable.chmod(0o755)
        self.entry = self.stage / "scripts/backup/backup-entrypoint.sh"
        self.entry.parent.mkdir(parents=True)
        self.entry.write_bytes(b"test")
        self.entry.chmod(0o755)
        self.migrate = self.stage / "backend/bin/migrate-linux"
        self.migrate.write_bytes(b"migrator")
        self.migrate.chmod(0o755)
        data = {"commit": self.sha, "artifacts": {
            "server_linux_sha256": hashlib.sha256(self.executable.read_bytes()).hexdigest(),
            "migrate_linux_sha256": hashlib.sha256(self.migrate.read_bytes()).hexdigest(),
        }}
        (self.stage / "release.json").write_text(json.dumps(data), encoding="utf-8")
        with tarfile.open(self.source, "w") as archive:
            script = tarfile.TarInfo("scripts/backup/backup-entrypoint.sh")
            script.mode = 0o775
            script.size = 4
            archive.addfile(script, io.BytesIO(b"test"))

    def test_both_deploy_modes_check_the_runtime_before_replacing_services(self):
        repo = Path(__file__).resolve().parents[2]
        script = (repo / "deploy.ps1").read_text(encoding="utf-8")
        remote, local = script.split("# Only committed source enters a release;", 1)
        for mode in (remote, local):
            self.assertIn("go build -tags=nodynamic", mode)
            self.assertLess(mode.index("scripts/release/check_runtime.py"),
                            mode.index("scripts/deploy_remote.py"))
        self.assertIn("scripts/release/package_local.py", local)
        staged = (repo / "scripts/release/make_release.sh").read_text(encoding="utf-8")
        self.assertIn('"$GO_BIN" build -tags=nodynamic', staged)

    def test_windows_pack_restores_git_exec_bits_and_clears_world_write(self):
        for file in (self.entry, self.executable, self.migrate):
            file.chmod(0o666)
        public = self.stage / "dist"
        public.mkdir()
        (public / "index.html").write_bytes(b"public")
        (public / "index.html").chmod(0o755)
        package(self.stage, self.source, self.out)
        with tarfile.open(self.out) as archive:
            modes = {str(Path(m.name).as_posix()): m.mode for m in archive}
            for member in ("backend/bin/server-linux", "backend/bin/migrate-linux",
                           "scripts/backup/backup-entrypoint.sh", "dist"):
                self.assertEqual(modes[member], 0o755)
            self.assertEqual(modes["dist/index.html"], 0o644)
            self.assertFalse(any(mode & 0o022 for mode in modes.values()))
            self.assertEqual(archive.extractfile("./backend/bin/server-linux").read(), b"fixture")

    @patch("check_runtime.subprocess.run")
    def test_only_the_isolated_application_config_error_is_accepted(self, run):
        image = b"sha256:" + b"a" * 64
        for code, output, wanted in [
            (255, b"exec /app/server: no such file or directory", False),
            (1, b"arbitrary error", False),
            (0, b"", False),
            (1, b"configuration error: missing setting required in production", True),
        ]:
            with self.subTest(code=code, wanted=wanted):
                run.side_effect = [subprocess.CompletedProcess([], 0, image),
                                   subprocess.CompletedProcess([], code, output)]
                if wanted:
                    verify(self.stage, self.sha)
                else:
                    with self.assertRaises(RuntimeError):
                        verify(self.stage, self.sha)
                args = run.call_args.args[0]
                self.assertIn("--network=none", args)
                self.assertIn("--read-only", args)
                self.assertIn("--pull=never", args)
                self.assertIn("--cap-drop=ALL", args)
                self.assertNotIn("--env-file", args)
                self.assertEqual(args[-1], image.decode())

    @patch("check_runtime.subprocess.run")
    def test_altered_build_cannot_start(self, run):
        with self.assertRaises(RuntimeError):
            verify(self.stage, "d" * 40)
        self.executable.write_bytes(b"altered")
        with self.assertRaises(RuntimeError):
            verify(self.stage, self.sha)
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
