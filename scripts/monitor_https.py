"""Read-only external Sellersho sampling. Independent of rollout and rollback gates."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
import uuid


ORIGIN = "https://sellersho.com"
PATHS = ("/api/version", "/api/ready", "/")
TIMEOUT = 10
TIMINGS = ("namelookup", "connect", "appconnect", "pretransfer", "starttransfer", "total")
FORMAT = ("%{exitcode} %{http_code} %{size_download} %{num_connects} "
          + " ".join("%{time_" + t + "}" for t in TIMINGS) + "\\n")
# Only transport failures get a fresh connection. A 5xx, invalid response or
# TLS validation failure must stay visible even if another endpoint is healthy.
TRANSIENT = {6, 7, 18, 28, 52, 55, 56, 92}


def validate(path, body):
    if path == "/":
        return b"<html" in body[:2048].lower() and b"</html>" in body[-2048:].lower(), None
    try:
        data = json.loads(body)
    except (ValueError, UnicodeError):
        return False, None
    if not isinstance(data, dict):
        return False, None
    if path == "/api/ready":
        expected = {"status": "ok", "postgres": "up", "redis": "up"}
        return all(data.get(k) == v for k, v in expected.items()), None
    sha = data.get("commit")
    if not isinstance(sha, str) or not re.fullmatch("[0-9a-f]{40}", sha):
        return False, None
    return True, sha


def classify(record, stats, body):
    code, status, size, connects, *times = stats.split()
    dns, tcp, tls, prepared, first, total = map(float, times)
    record.update(http=int(status), wire_bytes=int(size), curl=int(code), connections=int(connects),
                  elapsed_ms=dict(zip(("dns", "tcp", "tls", "prepared", "first_byte", "total"),
                                      (round(float(t) * 1000, 2) for t in times))))
    if record["curl"]:
        record["outcome"] = "transport"
        # Some curl builds report pretransfer == starttransfer == total on
        # handshake expiry. Check the TLS milestone before trusting these.
        if record["http"] or record["wire_bytes"]:
            phase = "response_body"
        elif tls:
            phase = "response_headers"
        elif tcp:
            phase = "tls"
            record["elapsed_ms"].update(prepared=None, first_byte=None)
        elif not record["connections"] and prepared and prepared < total and not dns:
            phase = "response_headers"
        else:
            phase = "tcp" if dns else "dns_or_connect"
        record["phase"] = phase
    elif record["http"] != 200:
        record["outcome"] = "http_error"
    else:
        valid, sha = validate(record["path"], body.read_bytes())
        record["outcome"] = "ok" if valid else "invalid_response"
        if sha:
            record["commit"] = sha


def sample(traces, attempt):
    # One curl process per batch lets GETs reuse the same verified TLS connection.
    # --next keeps each request identifiable. The process exit code alone only
    # reflects the final transfer, so inspect each individual write-out line.
    started = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    records = [dict(batch_utc=started, path=path, id=f"{trace}-{attempt}",
                    attempt=attempt, outcome="probe_error") for path, trace in traces.items()]
    with tempfile.TemporaryDirectory() as tmp:
        args = ["curl", "-q"]
        for i, record in enumerate(records):
            if i:
                args.append("--next")
            args.extend(["--silent", "--compressed", "--max-time", str(TIMEOUT),
                         "--connect-timeout", str(min(TIMEOUT, 5)), "--max-filesize", "1048576",
                         "--output", str(Path(tmp) / str(i)), "--write-out", FORMAT,
                         "--user-agent", "SellershoMonitor/" + record["id"], ORIGIN + record["path"]])
        try:
            proc = subprocess.run(args, capture_output=True, timeout=TIMEOUT * len(records) + 2)
        except (OSError, subprocess.TimeoutExpired):
            return records
        lines = proc.stdout.splitlines()
        if len(lines) != len(records):
            return records
        for i, record in enumerate(records):
            try:
                classify(record, lines[i], Path(tmp) / str(i))
            except (OSError, ValueError):
                record["outcome"] = "probe_error"
    return records


def check():
    traces = {path: uuid.uuid4().hex[:16] for path in PATHS}
    pending = traces
    for attempt in (1, 2):
        retry = {}
        for result in sample(pending, attempt):
            print(json.dumps(result, separators=(",", ":")), flush=True)
            if result["outcome"] == "ok":
                yield "ok" if attempt == 1 else "recovered"
            elif (attempt == 1 and result["outcome"] == "transport" and
                  result["curl"] in TRANSIENT and result["http"] in (0, 200)):
                retry[result["path"]] = traces[result["path"]]
            else:
                yield "failed"
        if not retry:
            return
        pending = retry
        time.sleep(0.5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, default=1)
    parser.add_argument("--interval", type=int, default=4, help="seconds between rounds")
    args = parser.parse_args()
    if args.rounds < 1 or args.interval < 1:
        parser.error("rounds and interval must be positive")
    counts = dict(ok=0, recovered=0, failed=0)
    for i in range(args.rounds):
        if i:
            time.sleep(args.interval)
        for result in check():
            counts[result] += 1
    print(json.dumps(counts))
    return 1 if counts["failed"] else 2 if counts["recovered"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
