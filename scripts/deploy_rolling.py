"""Temporary same-release capacity for the single-host Compose deployment."""

import copy
import ipaddress
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time


def redirected_edge(config, frontend, backend):
    """Keep the live TLS, host matching, auth and timeout policies verbatim."""
    updated = copy.deepcopy(config)
    replacements = {"frontend:80": frontend + ":80", "backend:8080": backend + ":8080"}
    seen = set()

    def walk(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if key == "dial" and isinstance(child, str) and child in replacements:
                    value[key] = replacements[child]
                    seen.add(child)
                elif key == "endpoint" and isinstance(child, str) and child.startswith("http://backend:8080/"):
                    value[key] = child.replace("http://backend:8080/", "http://" + backend + ":8080/", 1)
                else:
                    walk(child)
        elif isinstance(value, list):
            for child in value:
                walk(child)

    walk(updated.get("apps", {}))
    if seen != set(replacements):
        raise RuntimeError("Unexpected live Caddy upstream configuration")
    return updated


def config_snapshot(run, edge):
    return json.loads(run("docker", "exec", edge, "wget", "-qO-", "http://127.0.0.1:2019/config/", capture=True))


def wait_for_drain(connections, *, quiet=10, timeout=180, interval=0.25):
    """Wait for a continuous quiet window, including old edge auth handoffs."""
    deadline = time.monotonic() + timeout
    clear_since = None
    while True:
        busy = connections()
        now = time.monotonic()
        if busy:
            clear_since = None
        elif clear_since is None:
            clear_since = now
        elif now - clear_since >= quiet:
            return
        if now >= deadline:
            raise RuntimeError("Old upstream connections did not drain; both releases remain available")
        time.sleep(interval)


def has_upstream_sockets(table, destinations):
    remote_addresses = {
        f"{ipaddress.IPv4Address(ip).packed[::-1].hex().upper()}:{port:04X}"
        for ip, port in destinations
    }
    for row in table.splitlines()[1:]:
        fields = row.split()
        if len(fields) >= 4 and fields[2] in remote_addresses and fields[3] in {"01", "02", "08"}:
            return True
    return False


class RollingBridge:
    """Stage old code on spare containers, proving it works before taking traffic."""

    def __init__(self, run, inspect, root, edge, revision, primary):
        self.run = run
        self.inspect = inspect
        self.root = root
        self.edge = edge
        self.revision = revision
        self.primary = primary
        self.backend = "drup-bridge-backend"
        self.frontend = "drup-bridge-frontend"
        self.created = []
        self.network = None
        self.original = None
        self.temporary = None
        self.on_bridge = False
        self.unsafe = False
        self.contract = None
        self.release_contracts = {}
        self.configure_spare = None
        self.forward_only = False
        self.exposed = False

    def reload(self, config):
        # Pipe via stdin. Never print the live configuration or its values.
        completed = subprocess.run(
            ["docker", "exec", "-i", self.edge, "sh", "-ceu",
             'p=$(mktemp); trap \'rm -f "$p"\' EXIT; cat > "$p"; caddy reload --config "$p"'],
            input=json.dumps(config), text=True, capture_output=True, timeout=180,
        )
        if completed.returncode:
            raise RuntimeError("Caddy rejected the live route change")
        if config_snapshot(self.run, self.edge) != config:
            raise RuntimeError("Caddy did not acknowledge the expected route configuration")

    def probe(self, hostname, port, path, *, edge=False):
        # Edge probes originate on the host with TLS validation. Container
        # probes stay on the private network and use the real host header.
        if edge:
            return self.run("curl", "--fail", "--silent", "--show-error", "--max-time", "8",
                            "--resolve", f"{self.primary}:443:127.0.0.1",
                            f"https://{self.primary}{path}", capture=True)
        return self.run("docker", "exec", self.edge, "wget", "-qO-", "-T", "8",
                        "--header", "Host: " + self.primary, f"http://{hostname}:{port}{path}", capture=True)

    def verify(self, expected, frontend=""):
        def read(path):
            return json.loads(self.probe(frontend, 80, path, edge=not frontend))

        version = read("/api/version")
        contract = self.release_contracts.get(expected, self.contract)
        if version.get("commit") != expected or (contract and
                any(version.get(k) != contract for k in ("routesHash", "contractVersion"))):
            raise RuntimeError("Upstream release identity mismatch")
        ready = read("/api/ready")
        if any(ready.get(k) != v for k, v in (("status", "ok"), ("postgres", "up"), ("redis", "up"))):
            raise RuntimeError("Upstream is not ready")

    def wait_ready(self):
        deadline = time.monotonic() + 55
        while True:
            try:
                self.verify(self.revision, self.frontend)
                self.probe(self.frontend, 80, "/")
                return
            except (subprocess.CalledProcessError, ValueError, KeyError):
                if time.monotonic() >= deadline:
                    raise RuntimeError("Temporary release bridge is not ready") from None
                time.sleep(1)

    def start_container(self, name, live, source_overrides, env_file=None):
        if live["Config"].get("Entrypoint") and name == self.backend:
            raise RuntimeError("Unexpected backend entrypoint")
        command = ["docker", "run", "--pull", "never", "--detach", "--name", name,
                   "--network", self.network, "--restart", "unless-stopped",
                   "--stop-timeout", "30",
                   "--memory", str(live["HostConfig"]["Memory"]),
                   "--cpus", str(live["HostConfig"]["NanoCpus"] / 1e9),
                   "--pids-limit", str(live["HostConfig"]["PidsLimit"]),
                   "--log-driver", "json-file", "--log-opt", "max-size=10m",
                   "--log-opt", "max-file=3"]
        if env_file:
            command += ["--env-file", str(env_file)]
        for mount in live["Mounts"]:
            destination = mount["Destination"]
            if mount["Type"] != "bind" or destination not in source_overrides:
                raise RuntimeError("Unexpected mount on the running application")
            source = source_overrides[destination] or mount["Source"]
            command += ["-v", f"{source}:{destination}" + ("" if mount["RW"] else ":ro")]
        if {m["Destination"] for m in live["Mounts"]} != set(source_overrides):
            raise RuntimeError("Missing mount on the running application")
        command += [live["Image"], *live["Config"]["Cmd"]]
        self.run(*command, capture=True)
        self.created.append(name)

    def prepare(self):
        self.original = config_snapshot(self.run, self.edge)
        if self.original.get("apps", {}).get("http", {}).get("grace_period"):
            raise RuntimeError("A finite Caddy grace period needs separate review")
        self.temporary = redirected_edge(self.original, self.frontend, self.backend)
        backend, frontend, edge = map(self.inspect, ("drup_backend", "drup_frontend", self.edge))
        common = set(backend["NetworkSettings"]["Networks"]) & set(frontend["NetworkSettings"]["Networks"]) & set(edge["NetworkSettings"]["Networks"])
        if len(common) != 1:
            raise RuntimeError("Expected one shared application network")
        self.network = common.pop()
        network = json.loads(self.run("docker", "network", "inspect", self.network, capture=True))[0]
        if network["EnableIPv6"]:
            raise RuntimeError("IPv6 upstream draining needs separate support")
        # Reserve room for the second backend/nginx before the origin is
        # asked to carry two copies and a production workload at once.
        memory = Path("/proc/meminfo").read_text(encoding="ascii")
        available = re.search(r"^MemAvailable:\s+(\d+)\s+kB$", memory, re.MULTILINE)
        limits = [app["HostConfig"]["Memory"] for app in (backend, frontend)]
        if not available or min(limits) <= 0 or int(available[1]) * 1024 < sum(limits) + 256 * 1024**2:
            raise RuntimeError("Insufficient measured memory headroom for two application pairs")
        assets = sum(p.stat().st_size for p in (self.root / "dist").rglob("*") if p.is_file())
        if shutil.disk_usage(self.root).free < 2 * assets + 1024**3:
            raise RuntimeError("Insufficient disk for asset retention and recovery")
        # Location is under the private install directory. The nginx config
        # remains mounted until cleanup, and the env file is removed at once.
        self.stage = Path(tempfile.mkdtemp(prefix=".bridge-", dir=self.root))
        stage = self.stage
        env = backend["Config"]["Env"]
        if any(not re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]*=[^\r\n]*", value) for value in env):
            raise RuntimeError("Unsupported runtime environment format")
        env_file = stage / "backend.env"
        env_file.write_text("\n".join(env) + "\n", encoding="utf-8")
        try:
            self.start_container(self.backend, backend, {
                "/app/server": None, "/app/migrations": None, "/app/static": None, "/app/catalog-originals": None,
            }, env_file)
        finally:
            env_file.unlink()
        nginx = stage / "nginx.conf"
        original_nginx = (self.root / "nginx.conf").read_text(encoding="utf-8")
        if "proxy_pass http://backend:8080" not in original_nginx:
            raise RuntimeError("Unexpected nginx upstream")
        if self.configure_spare:
            original_nginx = self.configure_spare(original_nginx)
        nginx.write_text(original_nginx.replace("http://backend:8080", "http://" + self.backend + ":8080"), encoding="utf-8")
        self.start_container(self.frontend, frontend, {
            "/usr/share/nginx/html": None, "/etc/nginx/conf.d/default.conf": nginx, "/var/log/nginx": None,
        })
        self.wait_ready()

    def switch(self):
        self.verify(self.revision, self.frontend)
        if config_snapshot(self.run, self.edge) != self.original:
            raise RuntimeError("Live edge changed during deployment")
        # Set first: a lost response may follow a successful reload. Failure
        # recovery must preserve both sets until the actual route is known.
        self.on_bridge = True
        self.reload(self.temporary)
        self.verify(self.revision)
        self.drain("drup_frontend", "drup_backend")

    def drain(self, frontend, backend):
        names = ((frontend, 80), (backend, 8080))
        destinations = [(self.inspect(name)["NetworkSettings"]["Networks"][self.network]["IPAddress"], port)
                        for name, port in names]
        wait_for_drain(lambda: has_upstream_sockets(
            self.run("docker", "exec", self.edge, "cat", "/proc/net/tcp", capture=True),
            destinations,
        ))

    def restore(self, expected):
        self.verify(expected, "frontend")
        if self.forward_only:
            # A lost reload response may follow a committed multi-parcel order.
            # Leave both pairs intact for inspection on any later failure.
            self.exposed = True
            self.reload(self.original)
            self.verify(expected)
            self.drain(self.frontend, self.backend)
            self.on_bridge = False
            return
        try:
            self.reload(self.original)
            self.verify(expected)
            self.drain(self.frontend, self.backend)
        except Exception:
            # A failed verification may follow accepted writes. Never replace
            # the candidate until traffic has returned and drained again.
            self.unsafe = True
            self.reload(self.temporary)
            self.verify(self.revision)
            self.drain("drup_frontend", "drup_backend")
            self.unsafe = False
            raise
        self.on_bridge = False

    def cleanup(self):
        if self.on_bridge:
            return
        for name in reversed(self.created):
            self.run("docker", "stop", name, capture=True)
            self.run("docker", "rm", name, capture=True)
        if hasattr(self, "stage"):
            (self.stage / "nginx.conf").unlink(missing_ok=True)
            self.stage.rmdir()
