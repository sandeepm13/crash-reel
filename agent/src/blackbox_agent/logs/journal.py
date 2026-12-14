"""Follows the systemd journal (journalctl -f -o json) in a background thread."""

from __future__ import annotations

import json
import logging
import queue
import subprocess
import threading
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import IO

from blackbox_agent.logs.cursor import CursorStore
from blackbox_agent.logs.levels import LogLevel, detect_level

log = logging.getLogger(__name__)

MAX_QUEUED_ENTRIES = 50_000
RESTART_DELAY_SECONDS = 5.0


@dataclass(frozen=True)
class JournalEntry:
    t: str
    source: str
    level: LogLevel
    line: str
    cursor: str | None
    # The raw journal fields, for crash detectors (UNIT, CONTAINER_NAME, _TRANSPORT, ...).
    fields: dict[str, object] = field(repr=False, compare=False)


EntryListener = Callable[[JournalEntry], None]


def iso_from_micros(micros: str | int) -> str:
    when = datetime.fromtimestamp(int(micros) / 1_000_000, tz=timezone.utc)
    return when.strftime("%Y-%m-%dT%H:%M:%S.") + f"{when.microsecond // 1000:03d}Z"


def _message_text(value: object) -> str:
    # journalctl -o json prints non-UTF-8 messages as a list of byte values.
    if isinstance(value, list):
        return bytes(b for b in value if isinstance(b, int) and 0 <= b < 256).decode(
            "utf-8", "replace"
        )
    return "" if value is None else str(value)


def source_of(fields: dict[str, object]) -> str:
    for key in ("CONTAINER_NAME", "_SYSTEMD_UNIT", "SYSLOG_IDENTIFIER"):
        value = fields.get(key)
        if isinstance(value, str) and value:
            return value[:255]
    if fields.get("_TRANSPORT") == "kernel":
        return "kernel"
    comm = fields.get("_COMM")
    return comm[:255] if isinstance(comm, str) and comm else "journal"


def parse_entry(raw: str) -> JournalEntry | None:
    try:
        fields = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(fields, dict):
        return None
    line = _message_text(fields.get("MESSAGE")).rstrip("\n")
    timestamp = fields.get("__REALTIME_TIMESTAMP")
    if not line or not isinstance(timestamp, (str, int)):
        return None
    try:
        priority = int(str(fields.get("PRIORITY", "")))
    except ValueError:
        priority = None
    cursor = fields.get("__CURSOR")
    return JournalEntry(
        t=iso_from_micros(timestamp),
        source=source_of(fields),
        level=detect_level(line, priority),
        line=line,
        cursor=cursor if isinstance(cursor, str) else None,
        fields=fields,
    )


def journal_command(cursor: str | None) -> list[str]:
    base = ["journalctl", "--follow", "--output=json", "--no-pager", "--quiet"]
    # Without a cursor, start from now: history before the agent was installed is not ours to send.
    return [*base, f"--after-cursor={cursor}"] if cursor else [*base, "--lines=0"]


ProcessFactory = Callable[[list[str]], "subprocess.Popen[str]"]


def _popen(cmd: list[str]) -> subprocess.Popen[str]:
    return subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )


class JournalFollower:
    """Reads entries as they arrive, hands each to listeners at once, and queues it for batching."""

    def __init__(self, cursors: CursorStore, process_factory: ProcessFactory = _popen) -> None:
        self._cursors = cursors
        self._process_factory = process_factory
        self._queue: queue.Queue[JournalEntry] = queue.Queue(maxsize=MAX_QUEUED_ENTRIES)
        self._listeners: list[EntryListener] = []
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._proc: subprocess.Popen[str] | None = None
        self._last_cursor: str | None = None
        self.dropped = 0

    def add_listener(self, listener: EntryListener) -> None:
        self._listeners.append(listener)

    def start(self) -> None:
        self._last_cursor = self._cursors.load()
        self._thread = threading.Thread(target=self._run, name="journal", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()

    def join(self, timeout: float | None = None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def drain(self, limit: int) -> list[JournalEntry]:
        entries: list[JournalEntry] = []
        while len(entries) < limit:
            try:
                entries.append(self._queue.get_nowait())
            except queue.Empty:
                break
        return entries

    def handle_lines(self, lines: Iterable[str]) -> None:
        for raw in lines:
            entry = parse_entry(raw)
            if entry is None:
                continue
            if entry.cursor:
                self._last_cursor = entry.cursor
            for listener in self._listeners:
                try:
                    listener(entry)
                except Exception:  # a broken detector must never stop log collection
                    log.exception("journal listener failed")
            try:
                self._queue.put_nowait(entry)
            except queue.Full:
                self.dropped += 1

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self._proc = self._process_factory(journal_command(self._last_cursor))
            except FileNotFoundError:
                log.warning("journalctl not found; journal logs and crash detection are off")
                return
            stdout: IO[str] | None = self._proc.stdout
            if stdout is not None:
                self.handle_lines(stdout)
            self._proc.wait()
            if not self._stop.is_set():
                log.warning("journalctl exited (code %s); restarting", self._proc.returncode)
                self._stop.wait(RESTART_DELAY_SECONDS)
