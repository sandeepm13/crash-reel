"""Tails plain log files, surviving logrotate (rename + new file, or copytruncate)."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger(__name__)

MAX_READ_BYTES = 1_000_000  # per file per poll, so a log storm can't stall the agent


@dataclass
class _FileState:
    inode: int
    offset: int
    partial: str = ""


def source_for(path: str) -> str:
    """/var/log/nginx/error.log -> nginx/error.log, /var/log/syslog -> syslog."""
    p = Path(path)
    parent = p.parent.name
    return f"{parent}/{p.name}" if parent and parent != "log" else p.name


class FileTailer:
    """Opens each file only while reading it, so rotation (even on Windows) is never blocked.

    The first time a file is seen we start at its end: only new lines are sent.
    """

    def __init__(self, paths: list[str]) -> None:
        self._states: dict[str, _FileState | None] = {}
        self.set_paths(paths)

    def set_paths(self, paths: list[str]) -> None:
        for path in paths:
            self._states.setdefault(path, None)
        for path in list(self._states):
            if path not in paths:
                del self._states[path]

    @property
    def paths(self) -> list[str]:
        return list(self._states)

    def poll(self) -> list[tuple[str, str]]:
        lines: list[tuple[str, str]] = []
        for path in list(self._states):
            lines.extend((source_for(path), line) for line in self._poll_file(path))
        return lines

    def _poll_file(self, path: str) -> list[str]:
        try:
            st = os.stat(path)
        except OSError:
            return []
        state = self._states.get(path)
        if state is None:
            self._states[path] = _FileState(inode=st.st_ino, offset=st.st_size)
            return []

        lines: list[str] = []
        if st.st_ino != state.inode:
            # Renamed away by logrotate: finish the old file (usually now path.1) first.
            lines.extend(self._finish_rotated(path, state))
            state.inode, state.offset, state.partial = st.st_ino, 0, ""
        elif st.st_size < state.offset:
            # Truncated in place (copytruncate): start again from the top.
            state.offset, state.partial = 0, ""
        lines.extend(self._read_new(path, state))
        return lines

    def _finish_rotated(self, path: str, state: _FileState) -> list[str]:
        rotated = f"{path}.1"
        try:
            if os.stat(rotated).st_ino == state.inode:
                return self._read_new(rotated, state, flush_partial=True)
        except OSError:
            pass
        return []

    def _read_new(self, path: str, state: _FileState, flush_partial: bool = False) -> list[str]:
        try:
            with open(path, "rb") as f:
                f.seek(state.offset)
                chunk = f.read(MAX_READ_BYTES)
        except OSError as exc:
            log.debug("cannot read %s: %s", path, exc)
            return []
        state.offset += len(chunk)
        text = state.partial + chunk.decode("utf-8", "replace")
        parts = text.split("\n")
        state.partial = "" if flush_partial else parts.pop()
        return [p.rstrip("\r") for p in parts if p.strip()]
