"""Spots crashes in the journal stream the agent already reads (no extra polling)."""

from __future__ import annotations

import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

from blackbox_agent.logs.journal import JournalEntry

CrashKind = Literal["service_failed", "container_exit", "oom_kill", "manual"]
DEBOUNCE_SECONDS = 120.0

_SIGNALS = {
    1: "SIGHUP",
    2: "SIGINT",
    3: "SIGQUIT",
    4: "SIGILL",
    6: "SIGABRT",
    7: "SIGBUS",
    8: "SIGFPE",
    9: "SIGKILL",
    11: "SIGSEGV",
    13: "SIGPIPE",
    15: "SIGTERM",
}


@dataclass(frozen=True)
class CrashEvent:
    kind: CrashKind
    target: str
    at: str
    exit_code: int | None = None
    signal: str | None = None
    process: str | None = None  # the killed process's name, for OOM kills
    pid: int | None = None

    def to_contract(self) -> dict[str, object]:
        crash: dict[str, object] = {"kind": self.kind, "target": self.target, "at": self.at}
        if self.exit_code is not None:
            crash["exitCode"] = self.exit_code
        if self.signal:
            crash["signal"] = self.signal
        return crash


# systemd (PID 1) messages about a unit; UNIT= names the unit.
_FAILED = re.compile(r"Failed with result '([\w-]+)'|entered failed state")
_MAIN_EXIT = re.compile(
    r"Main process exited, code=(exited|killed|dumped), status=(\d+)(?:/(\w+))?"
)
# Kernel OOM: the "oom-kill:" summary names the cgroup (and so the unit) of the victim.
_OOM_MEMCG = re.compile(r"oom-kill:.*task_memcg=([^,\s]+).*task=([^,\s]+),pid=(\d+)")
_OOM_KILLED = re.compile(
    r"(?:Out of memory|Memory cgroup out of memory): Killed process (\d+) \(([^)]+)\)"
)
_CONTAINER_EXIT = re.compile(
    r"container (?:die|died|exited|stop)\b.*?"
    r"(?:exit[_ ]?code|exitCode)[=: ]+(\d+).*?\bname[=: ]+([\w.-]+)",
    re.IGNORECASE,
)


def _unit_from_memcg(memcg: str) -> str | None:
    last = memcg.rstrip("/").rsplit("/", 1)[-1]
    return last if last.endswith(".service") else None


class CrashDetector:
    """Turns journal entries into CrashEvents. Remembers the last exit status per unit,
    because systemd logs "Main process exited, status=..." just before "Failed with result"."""

    def __init__(self) -> None:
        self._last_exit: dict[str, tuple[int | None, str | None]] = {}
        self._oom_units: dict[int, str] = {}

    def feed(self, entry: JournalEntry) -> CrashEvent | None:
        fields = entry.fields
        if fields.get("_TRANSPORT") == "kernel" or entry.source == "kernel":
            return self._kernel(entry)
        unit = fields.get("UNIT") or fields.get("USER_UNIT")
        if isinstance(unit, str) and unit:
            return self._systemd(entry, unit)
        return self._container(entry)

    def _kernel(self, entry: JournalEntry) -> CrashEvent | None:
        memcg = _OOM_MEMCG.search(entry.line)
        if memcg:
            unit = _unit_from_memcg(memcg.group(1))
            if unit:
                self._oom_units[int(memcg.group(3))] = unit
            return None
        killed = _OOM_KILLED.search(entry.line)
        if not killed:
            return None
        pid, name = int(killed.group(1)), killed.group(2)
        target = self._oom_units.pop(pid, None) or name
        return CrashEvent("oom_kill", target, entry.t, signal="SIGKILL", process=name, pid=pid)

    def _systemd(self, entry: JournalEntry, unit: str) -> CrashEvent | None:
        exited = _MAIN_EXIT.search(entry.line)
        if exited:
            code_kind, status = exited.group(1), int(exited.group(2))
            if code_kind == "exited":
                self._last_exit[unit] = (status, None)
            else:
                self._last_exit[unit] = (None, _SIGNALS.get(status, f"SIG{status}"))
            return None
        failed = _FAILED.search(entry.line)
        if not failed:
            return None
        exit_code, signal = self._last_exit.pop(unit, (None, None))
        kind: CrashKind = "oom_kill" if failed.group(1) == "oom-kill" else "service_failed"
        return CrashEvent(kind, unit, entry.t, exit_code=exit_code, signal=signal)

    def _container(self, entry: JournalEntry) -> CrashEvent | None:
        fields = entry.fields
        # Podman writes its events to the journal with structured fields.
        if fields.get("PODMAN_EVENT") in ("died", "stop"):
            code = int(
                str(fields.get("PODMAN_EXIT_CODE") or fields.get("CONTAINER_EXIT_CODE") or 0)
            )
            name = str(fields.get("PODMAN_NAME") or fields.get("CONTAINER_NAME") or "")
            return (
                CrashEvent("container_exit", name, entry.t, exit_code=code)
                if code and name
                else None
            )
        match = _CONTAINER_EXIT.search(entry.line)
        if match and int(match.group(1)) != 0:
            return CrashEvent(
                "container_exit", match.group(2), entry.t, exit_code=int(match.group(1))
            )
        return None


class Debouncer:
    """One investigation per target per 2 minutes: a crash-looping service is one story, not 50."""

    def __init__(
        self, window: float = DEBOUNCE_SECONDS, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._window = window
        self._clock = clock
        self._last: dict[str, float] = {}
        self._lock = threading.Lock()

    def allow(self, target: str) -> bool:
        now = self._clock()
        with self._lock:
            last = self._last.get(target)
            if last is not None and now - last < self._window:
                return False
            self._last[target] = now
            # Forget old targets so the map can't grow forever.
            self._last = {t: at for t, at in self._last.items() if now - at < self._window}
            return True
