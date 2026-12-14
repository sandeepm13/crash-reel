from __future__ import annotations

import json
from types import SimpleNamespace

import jsonschema

from blackbox_agent.discovery import (
    discover,
    discover_containers,
    discover_ports,
    discover_services,
    discover_software,
)
from blackbox_agent.runner import CommandResult
from conftest import FakeRunner, load_schema

UNITS = json.dumps(
    [
        {"unit": "nginx.service", "load": "loaded", "active": "active", "sub": "running"},
        {"unit": "crashlab.service", "load": "loaded", "active": "active", "sub": "running"},
    ]
)
NOW = 1772373600.0
CONTAINER_LOG = "\n".join(
    [
        json.dumps(
            {
                "CONTAINER_NAME": "redis-cache",
                "IMAGE_NAME": "redis:7-alpine",
                "__REALTIME_TIMESTAMP": str(int((NOW - 30) * 1e6)),
            }
        ),
        json.dumps(
            {"CONTAINER_NAME": "old-job", "__REALTIME_TIMESTAMP": str(int((NOW - 7200) * 1e6))}
        ),
        json.dumps({"MESSAGE": "no container field"}),
        "garbage",
    ]
)


def runner() -> FakeRunner:
    return FakeRunner(
        outputs={
            "systemctl list-units": CommandResult(0, UNITS, ""),
            "journalctl --since=-24h": CommandResult(0, CONTAINER_LOG, ""),
            "/usr/sbin/nginx -v": CommandResult(0, "", "nginx version: nginx/1.24.0 (Ubuntu)"),
        },
        binaries={"nginx": "/usr/sbin/nginx"},
    )


class FakePs:
    SOCK_STREAM = 1

    def net_connections(self, kind: str) -> list[SimpleNamespace]:
        addr = lambda port: SimpleNamespace(ip="0.0.0.0", port=port)  # noqa: E731
        return [
            SimpleNamespace(type=1, status="LISTEN", laddr=addr(80), raddr=(), pid=977),
            SimpleNamespace(
                type=1, status="LISTEN", laddr=addr(80), raddr=(), pid=977
            ),  # IPv6 twin
            SimpleNamespace(type=1, status="ESTABLISHED", laddr=addr(5555), raddr=addr(443), pid=1),
            SimpleNamespace(type=2, status="NONE", laddr=addr(53), raddr=(), pid=None),
        ]

    def Process(self, pid: int) -> SimpleNamespace:
        return SimpleNamespace(name=lambda: "nginx")


def test_services_from_systemctl_json() -> None:
    assert discover_services(runner()) == [
        {"name": "nginx", "unit": "nginx.service", "state": "running"},
        {"name": "crashlab", "unit": "crashlab.service", "state": "running"},
    ]


def test_ports_listening_only_deduplicated() -> None:
    assert discover_ports(FakePs()) == [
        {"port": 80, "protocol": "tcp", "process": "nginx"},
        {"port": 53, "protocol": "udp", "process": ""},
    ]


def test_containers_come_from_the_journal_not_the_docker_socket() -> None:
    r = runner()
    found = discover_containers(r, now=NOW)
    assert found == [
        {"name": "old-job", "image": "", "state": "quiet"},
        {"name": "redis-cache", "image": "redis:7-alpine", "state": "running"},
    ]
    assert not any("docker" in " ".join(c) for c in r.calls)


def test_software_version_from_stderr() -> None:
    found = discover_software(runner())
    assert found[0]["name"] == "nginx" and found[0]["version"] == "1.24.0"


def test_failing_commands_give_empty_lists() -> None:
    empty = FakeRunner()
    assert (
        discover_services(empty) == []
        and discover_containers(empty) == []
        and discover_software(empty) == []
    )


def test_full_discovery_matches_the_schema() -> None:
    body = {
        "serverId": "65f0c0ffee0000000000a001",
        "sentAt": "2026-03-01T14:00:00.000Z",
        **discover(runner(), FakePs()),
    }
    jsonschema.validate(body, load_schema("discovery"))
