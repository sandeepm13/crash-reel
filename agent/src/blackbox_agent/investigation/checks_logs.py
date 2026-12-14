"""Checks that read logs and history: what died, kernel log, service logs, auth log, changes."""

from __future__ import annotations

import os
import re
from datetime import datetime, timedelta, timezone

from blackbox_agent.detectors import _SIGNALS
from blackbox_agent.investigation.context import CheckContext, CheckOutput, is_unit, trim_raw
from blackbox_agent.logs.levels import detect_level

SERVICE_LOG_LINES = 200

# Lines worth keeping as evidence...
_KERNEL_INTERESTING = re.compile(
    r"Out of memory|oom-kill|invoked oom-killer|Memory cgroup out of memory"
)
# ...and what each fact counts (one OOM kill = one "Killed process" line).
_KERNEL_PATTERNS = {
    "oomKills": re.compile(r"Killed process \d+"),
    "segfaults": re.compile(r"segfault at|general protection fault|traps:"),
    "ioErrors": re.compile(
        r"I/O error|EXT4-fs error|XFS .* error|Buffer I/O error|blk_update_request"
    ),
    "hungTasks": re.compile(r"blocked for more than|soft lockup|hung_task"),
    "conntrackFull": re.compile(r"nf_conntrack: table full"),
}
_OOM_VICTIM = re.compile(r"Killed process (\d+) \(([^)]+)\)")


def _systemctl_show(ctx: CheckContext, unit: str) -> dict[str, str]:
    props = (
        "ActiveState,SubState,Result,ExecMainCode,ExecMainStatus,NRestarts,"
        "ExecMainStartTimestamp,InactiveEnterTimestamp"
    )
    result = ctx.runner.run(["systemctl", "show", unit, f"--property={props}", "--no-pager"])
    return dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)


def _parse_systemd_time(value: str) -> datetime | None:
    # e.g. "Sun 2026-03-01 14:00:18 UTC"
    match = re.search(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})", value)
    return datetime.strptime(match.group(1), "%Y-%m-%d %H:%M:%S") if match else None


def check_what_died(ctx: CheckContext) -> CheckOutput:
    crash = ctx.crash
    facts: dict[str, str | int | float | bool] = {"target": crash.target, "kind": crash.kind}
    if crash.exit_code is not None:
        facts["exitCode"] = crash.exit_code
    if crash.signal:
        facts["signal"] = crash.signal
    if crash.process:
        facts["process"] = crash.process
    raw = ""
    if is_unit(crash.target):
        show = _systemctl_show(ctx, crash.target)
        raw = "\n".join(f"{k}={v}" for k, v in show.items())
        facts["state"] = show.get("ActiveState", "unknown")
        facts["result"] = show.get("Result", "unknown")
        if show.get("NRestarts", "").isdigit():
            facts["restarts"] = int(show["NRestarts"])
        status = show.get("ExecMainStatus", "")
        if status.isdigit() and show.get("ExecMainCode") == "1" and "exitCode" not in facts:
            facts["exitCode"] = int(status)
        elif status.isdigit() and show.get("ExecMainCode") in ("2", "3") and "signal" not in facts:
            facts["signal"] = _SIGNALS.get(int(status), f"SIG{status}")
        started = _parse_systemd_time(show.get("ExecMainStartTimestamp", ""))
        stopped = _parse_systemd_time(show.get("InactiveEnterTimestamp", ""))
        if started and stopped and stopped >= started:
            facts["uptimeSeconds"] = int((stopped - started).total_seconds())
    return CheckOutput(ok=True, facts=facts, raw=raw)  # descriptive: it reports, it does not judge


def check_kernel_log(ctx: CheckContext) -> CheckOutput:
    result = ctx.runner.run(
        ["journalctl", "-k", "--since=-10min", "--no-pager", "--output=short-iso"]
    )
    if not result.ok and not result.stdout:
        raise RuntimeError(f"journalctl -k failed: {result.stderr.strip()[:200]}")
    combined = re.compile(
        "|".join([_KERNEL_INTERESTING.pattern, *(p.pattern for p in _KERNEL_PATTERNS.values())])
    )
    matched = [line for line in result.stdout.splitlines() if combined.search(line)]
    facts: dict[str, str | int | float | bool] = {
        name: sum(1 for line in matched if pattern.search(line))
        for name, pattern in _KERNEL_PATTERNS.items()
    }
    victims = [m for line in matched if (m := _OOM_VICTIM.search(line))]
    if victims:
        facts["oomVictimPid"], facts["oomVictim"] = int(victims[-1].group(1)), victims[-1].group(2)
    serious = facts["oomKills"] or facts["segfaults"] or facts["ioErrors"] or facts["hungTasks"]
    return CheckOutput(ok=not serious, facts=facts, raw=trim_raw("\n".join(matched), keep="tail"))


def _service_log_command(ctx: CheckContext) -> list[str]:
    base = ["journalctl", "--no-pager", "--output=cat", f"--lines={SERVICE_LOG_LINES}"]
    target = ctx.crash.target
    if is_unit(target):
        return [*base, f"--unit={target}"]
    if ctx.crash.kind == "container_exit":
        return [*base, f"CONTAINER_NAME={target}"]
    return [*base, f"_COMM={target[:15]}"]  # the kernel truncates process names to 15 chars


def check_service_logs(ctx: CheckContext) -> CheckOutput:
    result = ctx.runner.run(_service_log_command(ctx))
    if not result.ok and not result.stdout:
        raise RuntimeError(f"journalctl failed: {result.stderr.strip()[:200]}")
    lines = result.stdout.splitlines()
    errors = [line for line in lines if detect_level(line) in ("error", "fatal")]
    facts: dict[str, str | int | float | bool] = {"lines": len(lines), "errorLines": len(errors)}
    if errors:
        facts["lastError"] = errors[-1][:500]
    return CheckOutput(ok=not errors, facts=facts, raw=trim_raw("\n".join(lines), keep="tail"))


_SYSLOG_TIME = re.compile(r"^(\w{3}\s+\d{1,2} \d{2}:\d{2}:\d{2})")
_ISO_TIME = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?([+-]\d{2}:?\d{2}|Z)?")
_FAILED_SSH = re.compile(r"Failed password|Invalid user|authentication failure")
_FROM_IP = re.compile(r"from (\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{3,})")


def _line_time(line: str, now: datetime) -> datetime | None:
    iso = _ISO_TIME.match(line)
    if iso:
        when = datetime.fromisoformat(
            iso.group(1) + (iso.group(2) or "+00:00").replace("Z", "+00:00")
        )
        return when.astimezone(timezone.utc)
    classic = _SYSLOG_TIME.match(line)
    if (
        classic
    ):  # no year or zone in classic syslog: assume this year, server clock (UTC on most VMs)
        when = datetime.strptime(f"{now.year} {classic.group(1)}", "%Y %b %d %H:%M:%S")
        return when.replace(tzinfo=timezone.utc)
    return None


def _tail_lines(path: str, max_bytes: int = 512_000) -> list[str]:
    with open(path, "rb") as f:
        f.seek(0, os.SEEK_END)
        f.seek(max(0, f.tell() - max_bytes))
        return f.read().decode("utf-8", "replace").splitlines()


def check_auth_log(ctx: CheckContext) -> CheckOutput:
    since = ctx.now - timedelta(minutes=10)
    try:
        lines = _tail_lines(str(ctx.paths.auth_log))
    except OSError:
        result = ctx.runner.run(
            [
                "journalctl",
                "--unit=ssh",
                "--unit=sshd",
                "--since=-10min",
                "--no-pager",
                "--output=short-iso",
            ]
        )
        lines = result.stdout.splitlines()
    recent = [
        ln
        for ln in lines
        if _FAILED_SSH.search(ln) and (t := _line_time(ln, ctx.now)) and t >= since
    ]
    sources: dict[str, int] = {}
    for line in recent:
        if m := _FROM_IP.search(line):
            sources[m.group(1)] = sources.get(m.group(1), 0) + 1
    facts: dict[str, str | int | float | bool] = {"failedSshLogins10m": len(recent)}
    if sources:
        top = max(sources.items(), key=lambda kv: kv[1])
        facts["topSourceIp"], facts["topSourceCount"] = top
    return CheckOutput(
        ok=len(recent) < 20, facts=facts, raw=trim_raw("\n".join(recent[-30:]), keep="tail")
    )


def _apt_changes(text: str, since: datetime) -> list[str]:
    """Packages from /var/log/apt/history.log blocks that started after `since`."""
    packages: list[str] = []
    in_window = False
    for line in text.splitlines():
        if line.startswith("Start-Date:"):
            stamp = " ".join(line.split()[1:3])
            try:
                in_window = (
                    datetime.strptime(stamp, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
                    >= since
                )
            except ValueError:
                in_window = False
        elif in_window and line.split(":", 1)[0] in ("Install", "Upgrade", "Remove", "Purge"):
            # "Upgrade: openssl:amd64 (3.0.2-0ubuntu1.14, 3.0.2-0ubuntu1.15), libssl3:amd64 (...)"
            packages.extend(re.findall(r"([\w.+-]+):\w+ \(", line.split(":", 1)[1]))
    return packages


def _recently_changed(root: str, since_ts: float, limit: int = 50) -> list[str]:
    changed: list[str] = []
    stack = [root]
    while stack and len(changed) < limit:
        try:
            entries = list(os.scandir(stack.pop()))
        except OSError:
            continue
        for entry in entries:
            try:
                if entry.is_dir(follow_symlinks=False):
                    stack.append(entry.path)
                elif (
                    entry.is_file(follow_symlinks=False)
                    and entry.stat(follow_symlinks=False).st_mtime >= since_ts
                ):
                    changed.append(entry.path)
            except OSError:
                continue
    return sorted(changed)[:limit]


def check_recent_changes(ctx: CheckContext) -> CheckOutput:
    facts: dict[str, str | int | float | bool] = {}
    raw: list[str] = []
    try:
        marker = ctx.paths.deploy_marker.read_text(encoding="utf-8").strip().splitlines()
        stamp = datetime.fromtimestamp(ctx.paths.deploy_marker.stat().st_mtime, tz=timezone.utc)
        facts["lastDeployAt"] = stamp.isoformat().replace("+00:00", "Z")
        facts["minutesSinceDeploy"] = int((ctx.now - stamp).total_seconds() // 60)
        if marker:
            facts["lastDeploy"] = marker[0][:200]
        raw.append(f"last deploy: {facts['lastDeployAt']} {facts.get('lastDeploy', '')}")
    except OSError:
        pass
    try:
        packages = _apt_changes(
            ctx.paths.apt_history.read_text(encoding="utf-8", errors="replace"),
            ctx.now - timedelta(hours=24),
        )
    except OSError:
        packages = []
    facts["packagesChanged24h"] = len(packages)
    if packages:
        facts["packages"] = ", ".join(packages[:20])
        raw.append("packages changed in 24 h: " + ", ".join(packages[:50]))
    etc_changed = _recently_changed(
        str(ctx.paths.etc_dir), (ctx.now - timedelta(hours=2)).timestamp()
    )
    facts["etcFilesChanged2h"] = len(etc_changed)
    if etc_changed:
        facts["etcFiles"] = ", ".join(etc_changed[:10])
        raw.append("files changed under /etc in 2 h:\n" + "\n".join(f"  {p}" for p in etc_changed))
    boot = datetime.fromtimestamp(ctx.ps.boot_time(), tz=timezone.utc)
    facts["lastBoot"] = boot.isoformat().replace("+00:00", "Z")
    facts["minutesSinceBoot"] = int((ctx.now - boot).total_seconds() // 60)
    return CheckOutput(ok=True, facts=facts, raw=trim_raw("\n".join(raw)))
