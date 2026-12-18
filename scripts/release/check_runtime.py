"""Fail before backup or migrations if the staged binary cannot start on the host image."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys


def verify(stage: Path, commit: str):
    manifest = json.loads((stage / "release.json").read_text(encoding="utf-8"))
    if manifest["commit"] != commit:
        raise RuntimeError("Unexpected staged commit")
    for name in ("server", "migrate"):
        path = stage / f"backend/bin/{name}-linux"
        if path.is_symlink() or not path.is_file() or not os.access(path, os.X_OK):
            raise RuntimeError(f"Staged {name} is not executable")
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != manifest["artifacts"][f"{name}_linux_sha256"]:
            raise RuntimeError(f"Staged {name} digest differs from release manifest")
    if not os.access(stage / "scripts/backup/backup-entrypoint.sh", os.X_OK):
        raise RuntimeError("Staged backup entrypoint is not executable")

    # Use the image ID alone. Do not copy any live environment, mounts or
    # network settings. A runnable server must reach its fail-closed config
    # validation; the loader also exits nonzero when libc is missing.
    image = subprocess.run(
        ["docker", "inspect", "--format", "{{.Image}}", "drup_backend"],
        capture_output=True, check=True, timeout=10,
    ).stdout.decode("ascii").strip()
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", image):
        raise RuntimeError("Missing runtime image ID")
    binary = stage / "backend/bin/server-linux"
    probe = subprocess.run([
        "docker", "run", "--rm", "--pull=never", "--network=none", "--read-only",
        "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user", "65534:65534",
        "--memory=128m", "--pids-limit=48", "-e", "APP_ENV=production",
        "-v", f"{binary}:/app/server:ro", "--entrypoint=/app/server", image,
    ], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=20)
    if (probe.returncode != 1 or b"configuration error:" not in probe.stdout
            or b"required in production" not in probe.stdout):
        raise RuntimeError("Isolated backend startup probe failed; live services unchanged")


if __name__ == "__main__":
    verify(Path(sys.argv[1]), sys.argv[2])
    print("Release runtime preflight passed", flush=True)
