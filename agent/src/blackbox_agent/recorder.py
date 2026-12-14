"""Samples the host every tick: CPU, memory, swap, disk, load, network and top processes."""

from __future__ import annotations

from types import ModuleType
from typing import Any

import psutil

TOP_PROCESSES = 10


def _round(value: float, digits: int = 1) -> float:
    return round(float(value), digits)


class Recorder:
    def __init__(self, ps: ModuleType | Any = psutil, disk_path: str = "/") -> None:
        self._ps = ps
        self._disk_path = disk_path
        self._last_net: tuple[int, int] | None = None
        # The first cpu_percent(None) call only sets a baseline; prime it so tick one is real.
        self._ps.cpu_percent(interval=None)

    def _network_kb(self) -> tuple[float, float]:
        counters = self._ps.net_io_counters(pernic=True)
        received = sum(c.bytes_recv for name, c in counters.items() if name != "lo")
        sent = sum(c.bytes_sent for name, c in counters.items() if name != "lo")
        last, self._last_net = self._last_net, (received, sent)
        if last is None:
            return 0.0, 0.0
        # Counters reset when an interface goes down; never report a negative rate.
        return max(0, received - last[0]) / 1024, max(0, sent - last[1]) / 1024

    def sample_metrics(self, t: str) -> dict[str, object]:
        net_in, net_out = self._network_kb()
        return {
            "t": t,
            "cpu": _round(self._ps.cpu_percent(interval=None)),
            "memUsedPct": _round(self._ps.virtual_memory().percent),
            "swapUsedPct": _round(self._ps.swap_memory().percent),
            "diskUsedPct": _round(self._ps.disk_usage(self._disk_path).percent),
            "load1": round(self._ps.getloadavg()[0], 2),
            "netInKb": _round(net_in),
            "netOutKb": _round(net_out),
        }

    def sample_processes(self, t: str) -> dict[str, object]:
        rows: list[dict[str, object]] = []
        # process_iter caches Process objects between calls, which is what lets
        # cpu_percent compare against the previous tick.
        for proc in self._ps.process_iter(["pid", "name", "memory_info", "cpu_percent"]):
            info = proc.info
            mem = info.get("memory_info")
            if mem is None:
                continue
            rows.append(
                {
                    "name": (info.get("name") or "?")[:255],
                    "pid": int(info["pid"]),
                    "cpu": _round(info.get("cpu_percent") or 0.0),
                    "memMb": _round(mem.rss / (1024 * 1024)),
                }
            )
        rows.sort(key=lambda r: float(r["memMb"]), reverse=True)  # type: ignore[arg-type]
        return {"t": t, "top": rows[:TOP_PROCESSES]}
