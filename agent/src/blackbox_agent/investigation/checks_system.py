"""Checks of the machine itself: memory, disk, inodes, CPU, ports, network, clock."""

from __future__ import annotations

import contextlib
import socket
import time

import psutil

from blackbox_agent.investigation.context import CheckContext, CheckOutput

_SKIP_FS = ["-x", "tmpfs", "-x", "devtmpfs", "-x", "squashfs", "-x", "overlay", "-x", "efivarfs"]
FULL_PCT = 90


def _mb(value: float) -> int:
    return round(value / (1024 * 1024))


def check_memory(ctx: CheckContext) -> CheckOutput:
    vm, swap = ctx.ps.virtual_memory(), ctx.ps.swap_memory()
    procs = []
    for proc in ctx.ps.process_iter(["pid", "name", "memory_info"]):
        mem = proc.info.get("memory_info")
        if mem is not None:
            procs.append((mem.rss, proc.info.get("name") or "?", proc.info["pid"]))
    procs.sort(reverse=True)
    top = procs[:5]
    facts: dict[str, str | int | float | bool] = {
        "totalMb": _mb(vm.total),
        "usedPct": round(vm.percent, 1),
        "availableMb": _mb(vm.available),
        "swapTotalMb": _mb(swap.total),
        "swapUsedPct": round(swap.percent, 1),
    }
    if top:
        facts["topProcess"], facts["topProcessMemMb"] = top[0][1], _mb(top[0][0])
    raw = "\n".join(
        [
            f"memory: {facts['usedPct']}% used, "
            f"{facts['availableMb']} MB available of {facts['totalMb']} MB",
            f"swap: {facts['swapUsedPct']}% used of {facts['swapTotalMb']} MB",
            "top processes by memory:",
            *(f"  {name} (pid {pid}): {_mb(rss)} MB" for rss, name, pid in top),
        ]
    )
    return CheckOutput(ok=vm.percent < FULL_PCT and swap.percent < 80, facts=facts, raw=raw)


def parse_df(text: str) -> list[tuple[str, int, str]]:
    """Rows of `df -P` (works for -k and -i): (filesystem, use percent, mount point)."""
    rows = []
    for line in text.splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 6 and parts[4].endswith("%") and parts[4][:-1].isdigit():
            rows.append((parts[0], int(parts[4][:-1]), " ".join(parts[5:])))
    return rows


def _du_sizes(ctx: CheckContext, root: str) -> dict[str, int]:
    # du over a big /var can take long; `timeout` bounds it below the check's own limit.
    result = ctx.runner.run(["timeout", "4", "du", "-x", "-k", "-d", "3", root], timeout=5)
    sizes: dict[str, int] = {}
    for line in result.stdout.splitlines():
        size, _, path = line.partition("\t")
        if size.isdigit() and path:
            sizes[path.rstrip("/") or "/"] = int(size)
    return sizes


def _drill_down(sizes: dict[str, int], root: str) -> str:
    """Follows the largest child while it holds at least half its parent's space.

    /var -> /var/lib -> /var/lib/docker -> /var/lib/docker/containers: the answer is the
    folder that actually holds the space, which is what a fix command needs.
    """
    current = root
    while True:
        children = [p for p in sizes if p.rsplit("/", 1)[0] == current and p != current]
        if not children:
            return current
        biggest = max(children, key=lambda p: sizes[p])
        if sizes[biggest] < sizes.get(current, 0) / 2:
            return current
        current = biggest


def _biggest_folders(ctx: CheckContext) -> tuple[str, list[tuple[int, str]]]:
    root = ctx.paths.var_dir.as_posix().rstrip("/")
    sizes = _du_sizes(ctx, root)
    top = sorted(((kb, p) for p, kb in sizes.items() if p != root), reverse=True)[:8]
    return (_drill_down(sizes, root) if sizes else ""), top


def check_disk(ctx: CheckContext) -> CheckOutput:
    result = ctx.runner.run(["df", "-P", "-k", *_SKIP_FS])
    rows = parse_df(result.stdout)
    if not rows:
        raise RuntimeError(f"df failed: {result.stderr.strip()[:200]}")
    fs, max_pct, max_mount = max(rows, key=lambda r: r[1])
    facts: dict[str, str | int | float | bool] = {
        "rootUsedPct": next((pct for _, pct, mount in rows if mount == "/"), max_pct),
        "maxUsedPct": max_pct,
        "maxUsedMount": max_mount,
        "maxUsedDevice": fs,
    }
    raw = result.stdout
    if max_pct >= FULL_PCT:
        biggest, folders = _biggest_folders(ctx)
        if biggest and folders:
            facts["biggestFolder"] = biggest
            facts["biggestFolderMb"] = next((kb for kb, p in folders if p == biggest), 0) // 1024
            raw += "\nbiggest folders under /var:\n" + "\n".join(
                f"  {kb // 1024} MB  {p}" for kb, p in folders
            )
    return CheckOutput(ok=max_pct < FULL_PCT, facts=facts, raw=raw)


def check_inodes(ctx: CheckContext) -> CheckOutput:
    result = ctx.runner.run(["df", "-P", "-i", *_SKIP_FS])
    rows = [r for r in parse_df(result.stdout)]
    if not rows:
        raise RuntimeError(f"df -i failed: {result.stderr.strip()[:200]}")
    _, max_pct, mount = max(rows, key=lambda r: r[1])
    return CheckOutput(
        ok=max_pct < FULL_PCT,
        facts={"maxUsedPct": max_pct, "maxUsedMount": mount},
        raw=result.stdout,
    )


def check_cpu_load(ctx: CheckContext) -> CheckOutput:
    load1, load5, load15 = ctx.ps.getloadavg()
    cpus = ctx.ps.cpu_count() or 1
    procs = list(ctx.ps.process_iter(["pid", "name"]))
    for proc in procs:  # first call sets the baseline for per-process CPU
        with contextlib.suppress(psutil.Error):
            proc.cpu_percent(None)
    time.sleep(0.5)
    usage = []
    for proc in procs:
        try:
            usage.append((proc.cpu_percent(None), proc.info.get("name") or "?", proc.info["pid"]))
        except psutil.Error:
            continue
    top = sorted(usage, reverse=True)[:5]
    facts: dict[str, str | int | float | bool] = {
        "cpuCount": cpus,
        "load1": round(load1, 2),
        "load5": round(load5, 2),
        "load15": round(load15, 2),
        "loadPerCpu": round(load1 / cpus, 2),
    }
    if top:
        facts["topCpuProcess"], facts["topCpuPct"] = top[0][1], round(top[0][0], 1)
    raw = f"load average: {load1:.2f} {load5:.2f} {load15:.2f} on {cpus} CPUs\n" + "\n".join(
        f"  {name} (pid {pid}): {pct:.1f}% CPU" for pct, name, pid in top
    )
    return CheckOutput(ok=load1 / cpus < 2, facts=facts, raw=raw)


def check_ports(ctx: CheckContext) -> CheckOutput:
    listening: dict[int, str] = {}
    for conn in ctx.ps.net_connections(kind="tcp"):
        if conn.status == "LISTEN" and conn.laddr:
            name = ""
            if conn.pid:
                try:
                    name = ctx.ps.Process(conn.pid).name()
                except psutil.Error:
                    name = ""
            listening.setdefault(int(conn.laddr.port), name)
    facts: dict[str, str | int | float | bool] = {"listeningPorts": len(listening)}
    ok = True
    if ctx.usual_ports:
        port = ctx.usual_ports[0]
        facts["usualPort"] = port
        if port in listening:
            # Taken right after the crash: often another process grabbed it ("address in use").
            facts["usualPortState"] = "taken"
            facts["usualPortProcess"] = listening[port] or "unknown"
            ok = ctx.crash.kind not in ("service_failed", "container_exit")
        else:
            facts["usualPortState"] = "free"
    raw = "\n".join(f"tcp {port} {name or '?'}" for port, name in sorted(listening.items()))
    return CheckOutput(ok=ok, facts=facts, raw=raw)


def check_network(ctx: CheckContext) -> CheckOutput:
    facts: dict[str, str | int | float | bool] = {"ingestHost": ctx.ingest_host}
    try:
        socket.getaddrinfo(ctx.ingest_host, 443, type=socket.SOCK_STREAM)
        facts["dnsOk"] = True
    except OSError as exc:
        facts["dnsOk"] = False
        facts["dnsError"] = str(exc)[:200]
    route = ctx.runner.run(["ip", "route", "show", "default"])
    default = route.stdout.strip().splitlines()[0] if route.ok and route.stdout.strip() else ""
    facts["defaultRoute"] = default or "none"
    raw = f"dns {ctx.ingest_host}: {'ok' if facts['dnsOk'] else 'FAILED'}\n{route.stdout.strip()}"
    return CheckOutput(ok=bool(facts["dnsOk"]) and bool(default), facts=facts, raw=raw)


def check_clock(ctx: CheckContext) -> CheckOutput:
    result = ctx.runner.run(["timedatectl", "show", "--no-pager"])
    if not result.ok:
        raise RuntimeError(f"timedatectl failed: {result.stderr.strip()[:200]}")
    values = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)
    synced = values.get("NTPSynchronized") == "yes"
    facts: dict[str, str | int | float | bool] = {
        "synchronized": synced,
        "ntpService": "active" if values.get("NTP") == "yes" else "inactive",
        "timezone": values.get("Timezone", ""),
    }
    return CheckOutput(ok=synced, facts=facts, raw=result.stdout)
