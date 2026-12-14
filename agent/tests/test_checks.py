from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

from blackbox_agent.detectors import CrashEvent
from blackbox_agent.investigation.checks_config import check_certificates, check_config
from blackbox_agent.investigation.checks_logs import (
    check_auth_log,
    check_kernel_log,
    check_recent_changes,
    check_service_logs,
    check_what_died,
)
from blackbox_agent.investigation.checks_system import (
    check_clock,
    check_cpu_load,
    check_disk,
    check_inodes,
    check_memory,
    check_network,
    check_ports,
)
from blackbox_agent.investigation.context import RAW_MAX_BYTES, CheckContext, Paths, trim_raw
from blackbox_agent.runner import CommandResult
from conftest import FIXTURES, FakeRunner

NOW = datetime(2026, 3, 1, 14, 10, 5, tzinfo=timezone.utc)
OOM = CrashEvent(
    "oom_kill",
    "crashlab.service",
    "2026-03-01T14:09:59.000Z",
    signal="SIGKILL",
    process="node",
    pid=4121,
)


def text(*parts: str) -> str:
    return (FIXTURES.joinpath(*parts)).read_text(encoding="utf-8")


def ok(stdout: str) -> CommandResult:
    return CommandResult(0, stdout, "")


class FakePs:
    def __init__(self, mem_pct: float = 41.2) -> None:
        self.mem_pct = mem_pct

    def virtual_memory(self) -> SimpleNamespace:
        return SimpleNamespace(total=2 * 1024**3, available=1 * 1024**3, percent=self.mem_pct)

    def swap_memory(self) -> SimpleNamespace:
        return SimpleNamespace(total=0, percent=0.0)

    def process_iter(self, attrs: list[str]) -> list[SimpleNamespace]:
        def proc(pid: int, name: str, mb: int) -> SimpleNamespace:
            return SimpleNamespace(
                info={"pid": pid, "name": name, "memory_info": SimpleNamespace(rss=mb * 1024**2)},
                cpu_percent=lambda _i: float(mb) / 10,
            )

        return [proc(812, "mongod", 301), proc(977, "nginx", 12), proc(1, "systemd", 9)]

    def getloadavg(self) -> tuple[float, float, float]:
        return (5.0, 3.0, 1.0)

    def cpu_count(self) -> int:
        return 2

    def net_connections(self, kind: str) -> list[SimpleNamespace]:
        return [
            SimpleNamespace(status="LISTEN", laddr=SimpleNamespace(port=5000), pid=555),
            SimpleNamespace(status="LISTEN", laddr=SimpleNamespace(port=22), pid=None),
        ]

    def Process(self, pid: int) -> SimpleNamespace:
        return SimpleNamespace(name=lambda: "python3")

    def boot_time(self) -> float:
        return datetime(2026, 2, 20, 8, 0, tzinfo=timezone.utc).timestamp()


def ctx(runner: FakeRunner, tmp_path: Path | None = None, **kwargs: object) -> CheckContext:
    paths = Paths(
        auth_log=FIXTURES / "common" / "auth.log",
        apt_history=FIXTURES / "common" / "apt-history.log",
        deploy_marker=(tmp_path or Path("/nonexistent")) / "last-deploy",
        etc_dir=(tmp_path or Path("/nonexistent")) / "etc",
        var_dir=Path("/var"),
        letsencrypt_live=(tmp_path or Path("/nonexistent")) / "letsencrypt" / "live",
        nginx_dir=(tmp_path or Path("/nonexistent")) / "nginx",
    )
    defaults: dict[str, object] = {
        "crash": OOM,
        "runner": runner,
        "now": NOW,
        "ingest_host": "localhost",
        "ps": FakePs(),
        "paths": paths,
    }
    defaults.update(kwargs)
    return CheckContext(**defaults)  # type: ignore[arg-type]


def test_what_died_reads_systemctl_show() -> None:
    out = check_what_died(
        ctx(FakeRunner({"systemctl show crashlab.service": ok(text("oom", "systemctl-show.txt"))}))
    )
    assert out.ok
    assert out.facts == {
        "target": "crashlab.service",
        "kind": "oom_kill",
        "signal": "SIGKILL",
        "process": "node",
        "state": "failed",
        "result": "oom-kill",
        "restarts": 0,
        "uptimeSeconds": 582,
    }


def test_kernel_log_finds_the_oom_kill() -> None:
    out = check_kernel_log(ctx(FakeRunner({"journalctl -k": ok(text("oom", "kernel.txt"))})))
    assert not out.ok
    assert (
        out.facts["oomKills"] == 1
        and out.facts["oomVictim"] == "node"
        and out.facts["oomVictimPid"] == 4121
    )
    assert "Out of memory: Killed process 4121 (node)" in out.raw
    assert "link up" not in out.raw  # only matched lines are kept


def test_memory_top_processes() -> None:
    out = check_memory(ctx(FakeRunner()))
    assert out.ok and out.facts["topProcess"] == "mongod" and out.facts["topProcessMemMb"] == 301
    assert not check_memory(ctx(FakeRunner(), ps=FakePs(mem_pct=97.0))).ok


def test_full_disk_lists_the_biggest_folders() -> None:
    runner = FakeRunner(
        {
            "df -P -k": ok(text("disk-full", "df.txt")),
            "timeout 4 du": ok(text("disk-full", "du.txt")),
        }
    )
    out = check_disk(ctx(runner))
    assert not out.ok
    assert out.facts["maxUsedPct"] == 100 and out.facts["maxUsedMount"] == "/"
    assert out.facts["biggestFolder"] == "/var/lib/docker/containers"
    assert out.facts["biggestFolderMb"] == 18432
    assert "/var/lib" in out.raw


def test_disk_below_90_skips_du() -> None:
    df = "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/root 100 50 50 50% /\n"
    runner = FakeRunner({"df -P -k": ok(df)})
    assert check_disk(ctx(runner)).ok
    assert not any(c[0] == "timeout" for c in runner.calls)


def test_inodes_ignore_filesystems_without_inodes() -> None:
    out = check_inodes(ctx(FakeRunner({"df -P -i": ok(text("disk-full", "df-i.txt"))})))
    assert out.ok and out.facts == {"maxUsedPct": 12, "maxUsedMount": "/"}


def test_cpu_load_per_cpu(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("blackbox_agent.investigation.checks_system.time.sleep", lambda _s: None)
    out = check_cpu_load(ctx(FakeRunner()))
    assert not out.ok and out.facts["loadPerCpu"] == 2.5 and out.facts["topCpuProcess"] == "mongod"


def test_service_logs_count_errors() -> None:
    runner = FakeRunner(
        {
            "journalctl --no-pager --output=cat --lines=200 --unit=crashlab.service": ok(
                text("oom", "service.txt")
            )
        }
    )
    out = check_service_logs(ctx(runner))
    assert not out.ok and out.facts["errorLines"] == 1
    assert "heap out of memory" in str(out.facts["lastError"])


def test_service_logs_for_containers_and_bare_processes() -> None:
    runner = FakeRunner({"journalctl": ok("")})
    check_service_logs(ctx(runner, crash=CrashEvent("container_exit", "web", "t", exit_code=1)))
    check_service_logs(ctx(runner, crash=CrashEvent("oom_kill", "a-very-long-process-name", "t")))
    assert runner.calls[0][-1] == "CONTAINER_NAME=web"
    assert runner.calls[1][-1] == "_COMM=a-very-long-pro"


def test_recent_changes(tmp_path: Path) -> None:
    (tmp_path / "etc" / "nginx").mkdir(parents=True)
    changed = tmp_path / "etc" / "nginx" / "nginx.conf"
    changed.write_text("x", encoding="utf-8")
    old = tmp_path / "etc" / "hosts"
    old.write_text("x", encoding="utf-8")
    os.utime(old, (NOW.timestamp() - 86_400, NOW.timestamp() - 86_400))
    os.utime(changed, (NOW.timestamp() - 600, NOW.timestamp() - 600))
    marker = tmp_path / "last-deploy"
    marker.write_text("v1.4.2 deployed by ci\n", encoding="utf-8")
    os.utime(marker, (NOW.timestamp() - 1800, NOW.timestamp() - 1800))

    out = check_recent_changes(ctx(FakeRunner(), tmp_path))
    assert out.facts["packagesChanged24h"] == 3
    assert out.facts["packages"] == "openssl, libssl3t64, nodejs"
    assert out.facts["etcFilesChanged2h"] == 1 and "nginx.conf" in str(out.facts["etcFiles"])
    assert (
        out.facts["lastDeploy"] == "v1.4.2 deployed by ci" and out.facts["minutesSinceDeploy"] == 30
    )
    assert out.facts["lastBoot"] == "2026-02-20T08:00:00Z"


def test_nginx_config_error() -> None:
    runner = FakeRunner(
        {"sudo -n /usr/sbin/nginx -t": CommandResult(1, "", text("nginx-error", "nginx-t.txt"))},
        binaries={"nginx": "/usr/sbin/nginx"},
    )
    out = check_config(
        ctx(runner, crash=CrashEvent("service_failed", "nginx.service", "t", exit_code=1))
    )
    assert not out.ok and out.facts["nginxConfigOk"] is False
    assert out.facts["nginxError"].startswith('nginx: [emerg] unknown directive "proxy_pas"')  # type: ignore[union-attr]


def test_config_check_without_nginx_and_with_unit_load_errors() -> None:
    runner = FakeRunner(
        {
            "systemctl list-units --all": ok(
                "broken.service not-found inactive dead broken.service\n"
            )
        }
    )
    out = check_config(ctx(runner))
    assert out.ok and out.facts == {"unitLoadErrors": 1}
    assert not any("nginx" in " ".join(c) for c in runner.calls)


def test_expired_certificate_from_file(tmp_path: Path) -> None:
    cert = tmp_path / "letsencrypt" / "live" / "example.com" / "cert.pem"
    cert.parent.mkdir(parents=True)
    cert.write_text(
        "-----BEGIN CERTIFICATE-----\nMII\n-----END CERTIFICATE-----\n", encoding="utf-8"
    )
    runner = FakeRunner(
        {"openssl x509 -noout -enddate -in": ok(text("cert-expired", "enddate.txt"))}
    )
    out = check_certificates(ctx(runner, tmp_path))
    assert not out.ok
    assert out.facts["expired"] == 1 and out.facts["soonestDomain"] == "example.com"
    assert out.facts["soonestExpiryDays"] == -45


def test_certificate_from_the_live_server_when_the_file_is_root_only(tmp_path: Path) -> None:
    (tmp_path / "letsencrypt" / "live" / "shop.example.com").mkdir(
        parents=True
    )  # cert.pem unreadable/missing
    pem = "-----BEGIN CERTIFICATE-----\nMIIabc\n-----END CERTIFICATE-----"
    runner = FakeRunner(
        {
            "openssl s_client -connect 127.0.0.1:443 -servername shop.example.com": ok(
                f"CONNECTED\n{pem}\n"
            ),
            "openssl x509 -noout -enddate": ok("notAfter=May  1 00:00:00 2026 GMT\n"),
        }
    )
    out = check_certificates(ctx(runner, tmp_path))
    assert (
        out.ok
        and out.facts["soonestExpiryDays"] == 60
        and out.facts["soonestDomain"] == "shop.example.com"
    )


def test_auth_log_counts_recent_failures_only() -> None:
    out = check_auth_log(ctx(FakeRunner()))
    assert (
        out.facts["failedSshLogins10m"] == 3
    )  # the 13:40 line is too old; the accepted login is not a failure
    assert out.facts["topSourceIp"] == "203.0.113.9" and out.facts["topSourceCount"] == 2


def test_ports_usual_port_taken_by_another_process() -> None:
    crash = CrashEvent("service_failed", "crashlab.service", "t", exit_code=1)
    out = check_ports(ctx(FakeRunner(), crash=crash, usual_ports=(5000,)))
    assert not out.ok
    assert out.facts["usualPortState"] == "taken" and out.facts["usualPortProcess"] == "python3"
    assert (
        check_ports(ctx(FakeRunner(), crash=crash, usual_ports=(8080,))).facts["usualPortState"]
        == "free"
    )


def test_network(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("socket.getaddrinfo", lambda *a, **k: [("ok",)])
    out = check_network(
        ctx(FakeRunner({"ip route show default": ok("default via 10.0.0.1 dev eth0 proto dhcp\n")}))
    )
    assert out.ok and out.facts["defaultRoute"] == "default via 10.0.0.1 dev eth0 proto dhcp"


def test_clock_not_synced() -> None:
    out = check_clock(
        ctx(FakeRunner({"timedatectl show": ok(text("common", "timedatectl-unsynced.txt"))}))
    )
    assert not out.ok and out.facts == {
        "synchronized": False,
        "ntpService": "inactive",
        "timezone": "Etc/UTC",
    }


def test_trim_raw_keeps_the_tail_of_logs() -> None:
    big = "\n".join(f"line {i} é" for i in range(2000))
    tail = trim_raw(big, keep="tail")
    assert len(tail.encode("utf-8")) <= RAW_MAX_BYTES
    assert tail.endswith("line 1999 é") and tail.startswith("...[trimmed]")
