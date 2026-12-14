"""Logs the agent's own CPU and memory every minute, and warns past its budget."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable

import psutil

log = logging.getLogger(__name__)

CPU_BUDGET_PCT = 1.0
MEMORY_BUDGET_MB = 50.0
INTERVAL_SECONDS = 60.0


class SelfMonitor:
    def __init__(
        self, process: psutil.Process | None = None, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._process = process or psutil.Process()
        self._clock = clock
        self._process.cpu_percent(interval=None)
        self._next = clock() + INTERVAL_SECONDS

    def tick(self) -> None:
        if self._clock() < self._next:
            return
        self._next = self._clock() + INTERVAL_SECONDS
        cpu = self._process.cpu_percent(interval=None)
        rss_mb = self._process.memory_info().rss / (1024 * 1024)
        over = cpu > CPU_BUDGET_PCT or rss_mb > MEMORY_BUDGET_MB
        (log.warning if over else log.info)("agent usage: cpu %.2f%%, memory %.1f MB", cpu, rss_mb)
