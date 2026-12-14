"""Collects one tick's samples and log lines into a Batch matching the shared schema."""

from __future__ import annotations

import logging
from collections import deque
from dataclasses import dataclass

log = logging.getLogger(__name__)

MAX_METRIC_POINTS = 120
MAX_LOG_LINES = 5000
MAX_LINE_CHARS = 4000
# Lines waiting beyond one batch's 5000 are carried over; past this we drop the oldest.
MAX_PENDING_LOG_LINES = 20_000


@dataclass(frozen=True)
class PendingLine:
    line: dict[str, str]
    cursor: str | None  # journal cursor, for lines from the journal


@dataclass(frozen=True)
class BuiltBatch:
    body: dict[str, object]
    cursor: str | None  # the last journal cursor included; saved once the batch is delivered


class BatchBuilder:
    def __init__(self) -> None:
        self._metrics: list[dict[str, object]] = []
        self._processes: list[dict[str, object]] = []
        self._logs: deque[PendingLine] = deque()
        self.dropped_lines = 0

    def add_metrics(self, point: dict[str, object]) -> None:
        self._metrics.append(point)

    def add_processes(self, snapshot: dict[str, object]) -> None:
        self._processes.append(snapshot)

    def add_log(
        self, t: str, source: str, level: str, line: str, cursor: str | None = None
    ) -> None:
        if len(self._logs) >= MAX_PENDING_LOG_LINES:
            self._logs.popleft()
            self.dropped_lines += 1
            if self.dropped_lines % 1000 == 1:
                log.warning("log backlog full; dropped %d lines so far", self.dropped_lines)
        record = {
            "t": t,
            "source": source[:255] or "unknown",
            "level": level,
            "line": line[:MAX_LINE_CHARS],
        }
        self._logs.append(PendingLine(record, cursor))

    @property
    def pending_logs(self) -> int:
        return len(self._logs)

    def build(self, server_id: str, sent_at: str) -> BuiltBatch | None:
        if not (self._metrics or self._processes or self._logs):
            return None
        metrics, self._metrics = self._metrics[-MAX_METRIC_POINTS:], []
        processes, self._processes = self._processes[-MAX_METRIC_POINTS:], []
        lines: list[dict[str, str]] = []
        cursor: str | None = None
        while self._logs and len(lines) < MAX_LOG_LINES:
            pending = self._logs.popleft()
            lines.append(pending.line)
            cursor = pending.cursor or cursor
        body: dict[str, object] = {
            "serverId": server_id,
            "sentAt": sent_at,
            "metrics": metrics,
            "processes": processes,
            "logs": lines,
        }
        return BuiltBatch(body=body, cursor=cursor)
