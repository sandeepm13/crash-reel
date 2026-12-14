"""Finds what runs on the server: services, listening ports, containers and known software."""

from __future__ import annotations

import glob
import json
import os
import re
import time
from dataclasses import dataclass
from types import ModuleType
from typing import Any

import psutil

from blackbox_agent.runner import Runner

CONTAINER_RECENT_SECONDS = 10 * 60


@dataclass(frozen=True)
class KnownSoftware:
    name: str
    binaries: tuple[str, ...]
    version_args: tuple[str, ...]
    log_globs: tuple[str, ...]


KNOWN_SOFTWARE: tuple[KnownSoftware, ...] = (
    KnownSoftware(
        "nginx", ("nginx",), ("-v",), ("/var/log/nginx/access.log", "/var/log/nginx/error.log")
    ),
    KnownSoftware(
        "apache2",
        ("apache2", "httpd"),
        ("-v",),
        ("/var/log/apache2/error.log", "/var/log/httpd/error_log"),
    ),
    KnownSoftware("mysql", ("mysqld", "mariadbd"), ("--version",), ("/var/log/mysql/error.log",)),
    KnownSoftware("postgresql", ("psql",), ("--version",), ("/var/log/postgresql/*.log",)),
    KnownSoftware("redis", ("redis-server",), ("--version",), ("/var/log/redis/*.log",)),
    KnownSoftware("mongod", ("mongod",), ("--version",), ("/var/log/mongodb/mongod.log",)),
)

_VERSION = re.compile(r"(\d+\.\d+(?:\.\d+)?)")


def discover_services(runner: Runner) -> list[dict[str, str]]:
    result = runner.run(
        [
            "systemctl",
            "list-units",
            "--type=service",
            "--state=running",
            "--output=json",
            "--no-pager",
        ],
        timeout=10,
    )
    if not result.ok:
        return []
    try:
        units = json.loads(result.stdout or "[]")
    except ValueError:
        return []
    services = []
    for unit in units if isinstance(units, list) else []:
        name = str(unit.get("unit", ""))
        if not name:
            continue
        services.append(
            {"name": name.removesuffix(".service"), "unit": name, "state": str(unit.get("sub", ""))}
        )
    return services[:1000]


def _process_name(ps: Any, pid: int | None) -> str:
    if not pid:
        return ""  # sockets of other users have no pid for a non-root agent
    try:
        return str(ps.Process(pid).name())
    except (psutil.Error, OSError):
        return ""


def discover_ports(ps: ModuleType | Any = psutil) -> list[dict[str, object]]:
    seen: dict[tuple[int, str], dict[str, object]] = {}
    try:
        connections = ps.net_connections(kind="inet")
    except (psutil.Error, OSError):
        return []
    for conn in connections:
        if not conn.laddr:
            continue
        is_tcp = conn.type == getattr(ps, "SOCK_STREAM", 1)
        if is_tcp and conn.status != "LISTEN":
            continue
        if not is_tcp and conn.raddr:
            continue
        key = (int(conn.laddr.port), "tcp" if is_tcp else "udp")
        if key not in seen:
            seen[key] = {
                "port": key[0],
                "protocol": key[1],
                "process": _process_name(ps, conn.pid)[:255],
            }
    return sorted(seen.values(), key=lambda p: (str(p["protocol"]), int(p["port"])))[:1000]  # type: ignore[call-overload]


def discover_containers(runner: Runner, now: float | None = None) -> list[dict[str, str]]:
    """Containers from journald entries (docker's journald log driver), never the Docker socket.

    The socket would give the agent root-equivalent power over the server; the journal is read-only.
    """
    result = runner.run(
        [
            "journalctl",
            "--since=-24h",
            "--output=json",
            "--output-fields=CONTAINER_NAME,IMAGE_NAME",
            "--no-pager",
            "--quiet",
            "--lines=20000",
            "_TRANSPORT=journal",
        ],
        timeout=10,
    )
    if not result.ok:
        return []
    now = time.time() if now is None else now
    latest: dict[str, tuple[float, str]] = {}
    for raw in result.stdout.splitlines():
        try:
            entry = json.loads(raw)
        except ValueError:
            continue
        name = entry.get("CONTAINER_NAME") if isinstance(entry, dict) else None
        if not isinstance(name, str) or not name:
            continue
        seen_at = int(entry.get("__REALTIME_TIMESTAMP", 0)) / 1_000_000
        image = str(entry.get("IMAGE_NAME") or latest.get(name, (0.0, ""))[1])
        if seen_at >= latest.get(name, (0.0, ""))[0]:
            latest[name] = (seen_at, image)
    return [
        {
            "name": name[:255],
            "image": image[:500],
            "state": "running" if now - seen_at <= CONTAINER_RECENT_SECONDS else "quiet",
        }
        for name, (seen_at, image) in sorted(latest.items())
    ][:500]


def _existing_logs(globs: tuple[str, ...]) -> list[str]:
    paths: list[str] = []
    for pattern in globs:
        paths.extend(p for p in sorted(glob.glob(pattern)) if os.path.isfile(p))
    return paths[:50]


def discover_software(runner: Runner) -> list[dict[str, object]]:
    found: list[dict[str, object]] = []
    for sw in KNOWN_SOFTWARE:
        binary = next((b for b in (runner.which(n) for n in sw.binaries) if b), None)
        if not binary:
            continue
        result = runner.run([binary, *sw.version_args], timeout=5)
        match = _VERSION.search(result.stdout + result.stderr)  # nginx -v prints to stderr
        found.append(
            {
                "name": sw.name,
                "version": match.group(1) if match else "",
                "logPaths": _existing_logs(sw.log_globs),
            }
        )
    return found


def discover(runner: Runner, ps: ModuleType | Any = psutil) -> dict[str, list[Any]]:
    return {
        "services": discover_services(runner),
        "containers": discover_containers(runner),
        "ports": discover_ports(ps),
        "software": discover_software(runner),
    }


def log_paths_from(discovery: dict[str, list[Any]]) -> list[str]:
    paths: list[str] = []
    for sw in discovery.get("software", []):
        paths.extend(sw.get("logPaths", []))
    return paths
