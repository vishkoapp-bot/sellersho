"""Small, deterministic helpers for the live rolling backend switch."""
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import shutil


_BACKEND_TARGET = re.compile(
    r"(?P<prefix>(?:\bserver\s+|\bproxy_pass\s+http://))"
    r"(?:backend|drup_backend_candidate_[0-9a-f]{12}):8080"
    r"(?P<suffix>[;/])"
)
_UNRESOLVED_BACKEND = re.compile(
    r"(?:\bserver\s+|\bproxy_pass\s+http://)backend:8080[;/]"
)
_ROUTED_BACKEND = re.compile(
    r"(?:\bserver\s+|\bproxy_pass\s+http://)"
    r"(?P<host>backend|drup_backend_candidate_[0-9a-f]{12}):8080[;/]"
)


def active_container(config_text):
    hosts = {match.group("host") for match in _ROUTED_BACKEND.finditer(config_text)}
    if len(hosts) != 1:
        raise ValueError("Nginx config does not identify exactly one active backend")
    host = hosts.pop()
    return "drup_backend" if host == "backend" else host


def route_backend(config_text, container_name):
    """Point every Nginx backend reference at one already-running candidate."""
    if not re.fullmatch(r"drup_backend_candidate_[0-9a-f]{12}", container_name):
        raise ValueError("invalid rolling backend identity")
    updated, count = _BACKEND_TARGET.subn(
        lambda match: match.group("prefix") + container_name + ":8080" + match.group("suffix"),
        config_text,
    )
    if not count:
        raise ValueError("Nginx config has no supported backend route")
    if _UNRESOLVED_BACKEND.search(updated):
        raise ValueError("Nginx config still contains an unresolved backend route")
    return updated, count


def candidate_compose(merged_config, *, candidate_name, image, binary_path, host_port):
    """Clone the merged backend service without sharing its name or host port."""
    if not re.fullmatch(r"drup_backend_candidate_[0-9a-f]{12}", candidate_name):
        raise ValueError("invalid rolling backend identity")
    if type(host_port) is not int or not 1024 <= host_port <= 65535:
        raise ValueError("invalid loopback API port")
    services = merged_config.get("services", {})
    if "backend" not in services:
        raise ValueError("merged Compose config has no backend service")
    service = copy.deepcopy(services["backend"])
    service.pop("build", None)
    service.pop("depends_on", None)
    service["image"] = image
    service["container_name"] = candidate_name
    service["restart"] = "no"
    service["ports"] = [f"127.0.0.1:{host_port}:8080"]
    service["labels"] = {
        **service.get("labels", {}),
        "com.sellersho.release.role": "rolling-candidate",
        "com.sellersho.release.container": candidate_name,
    }
    replaced = False
    for volume in service.get("volumes", []):
        if isinstance(volume, dict) and volume.get("target") == "/app/server":
            volume["source"] = binary_path
            volume["read_only"] = True
            replaced = True
    if not replaced:
        raise ValueError("backend service has no /app/server bind mount")
    return {"services": {candidate_name: service}}


def encode_compose_overlay(config):
    return json.dumps(config, sort_keys=True, separators=(",", ":")) + "\n"


def publish_dist(source, target, backup):
    """Publish browser files in place, retaining old hashed assets and pages."""
    source, target, backup = Path(source), Path(target), Path(backup)
    if not source.is_dir() or not target.is_dir() or backup.exists():
        raise ValueError("static publish paths are not in the expected state")
    shutil.copytree(target, backup, symlinks=False)
    files = sorted(path for path in source.rglob("*") if path.is_file())
    if any(path.is_symlink() for path in source.rglob("*")):
        raise ValueError("static release contains a symlink")
    assets = [path for path in files if "assets" in path.relative_to(source).parts]
    regular = [path for path in files if path not in assets]
    for item in assets:
        relative = item.relative_to(source)
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.exists():
            if _sha256(item) != _sha256(destination):
                raise ValueError("release reuses an existing hashed asset name with different content")
            continue
        _atomic_copy(item, destination)
    regular.sort(key=lambda item: (item.name == "index.html", str(item)))
    for item in regular:
        _atomic_copy(item, target / item.relative_to(source))


def restore_dist(backup, target):
    """Restore entry files while keeping assets from both releases."""
    backup, target = Path(backup), Path(target)
    if not backup.is_dir() or not target.is_dir():
        raise ValueError("static rollback paths are not in the expected state")
    files = sorted(path for path in backup.rglob("*") if path.is_file())
    files.sort(key=lambda item: (item.name == "index.html", str(item)))
    for item in files:
        if "assets" in item.relative_to(backup).parts:
            continue
        _atomic_copy(item, target / item.relative_to(backup))


def _sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.digest()


def _atomic_copy(source, destination):
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp = destination.with_name(destination.name + ".rolling-tmp")
    shutil.copy2(source, temp)
    os.replace(temp, destination)
