"""One-time repair for the audited effbfd8 legacy queue. Dry run by default."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

LIVE = "effbfd8a9396cdbe87327f5b5faad1027b1d8b91"
SQL = Path(__file__).with_suffix(".sql")


def execute(command, script, mobiles, mode="plan", digest=""):
    if mode not in ("plan", "apply", "undo") or (
        mode != "plan" and not re.fullmatch("[a-f0-9]{64}", digest)
    ):
        raise ValueError("invalid mode or plan fingerprint")
    if len(set(mobiles)) != 2:
        raise ValueError("unexpected admin policy")
    # Values go through stdin only. Neither mobile numbers nor request data
    # belong in the argument list, diagnostic stream or local workspace.
    policy = sorted(hashlib.sha256(m.encode()).hexdigest() for m in set(mobiles))
    prefix = (f"\\set permitted1 {policy[0]}\n\\set permitted2 {policy[1]}\n"
              f"\\set mode {mode}\n\\set digest '{digest if mode != 'plan' else ''}'\n")
    ret = subprocess.run(
        command + ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=terse", "-f", "-"],
        input=(prefix + script).encode(), capture_output=True, timeout=45
    )
    if ret.returncode:
        # Return the line and error class, never server DETAIL, row or parameters.
        msg = ret.stderr.decode(errors="replace")
        line = re.search(r"psql:<stdin>:(\d+)", msg)
        errors = ("unexpected scope or changed plan", "recovery has been consumed or changed",
                  "undo plan mismatch", "another recovery is running", "could not obtain lock",
                  "supplier is submitting", "notice mismatch", "canceling statement",
                  "duplicate key", "syntax error", "does not exist", "ambiguous")
        reason = next((s for s in errors if s in msg), "database command failed")
        raise RuntimeError(f"{reason} at line {line[1] if line else '?'}")
    lines = ret.stdout.decode().strip().splitlines()
    if not lines or not all(re.fullmatch(
            r"plan(?:\|\d+){6}\|(?:[a-f0-9]{64})?|already_recorded|already_undone|applied|undone", ln
    ) for ln in lines):
        raise RuntimeError("unconfirmed result: verify durable audit before any retry")
    return lines


def on_host(script, mode, digest):
    root = Path("/opt/drup")
    if (root / ".deployed-commit").read_text().strip() != LIVE:
        raise RuntimeError("release changed")
    policy = subprocess.check_output(
        ["git", "-C", str(root), "show", LIVE + ":backend/internal/accesspolicy/super_admin.go"]
    ).decode()
    mobiles = re.findall(r'^\s*"(09[0-9]{9})":\s*\{\},', policy, re.M)
    cmd = ["docker", "exec", "-i", "drup_postgres", "psql", "-U", "drup_admin", "-d", "drup_db"]
    for ln in execute(cmd, script, mobiles, mode, digest):
        print(ln)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("plan", "apply", "undo"), default="plan")
    parser.add_argument("--digest", default="")
    parser.add_argument("--live", action="store_true", required=True)
    args = parser.parse_args()
    if args.mode != "plan" and not re.fullmatch("[a-f0-9]{64}", args.digest):
        parser.error("a reviewed plan fingerprint is required")
    payload = Path(__file__).read_text(encoding="utf-8").split("# ENTRY" + " POINT")[0]
    payload += "\non_host(" + ",".join(map(json.dumps, (
        SQL.read_text(encoding="utf-8"), args.mode, args.digest
    ))) + ")\n"
    # No SSH file copy, application deployment, remote shell interpolation or restart.
    result = subprocess.run([
        "ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
        "-o", "ConnectTimeout=15", "sellersho-newserver", "python3 -"
    ], input=payload.encode(), timeout=75)
    return result.returncode


# ENTRY POINT
if __name__ == "__main__":
    sys.exit(main())
