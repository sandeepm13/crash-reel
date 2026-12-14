"""Remembers where the journal reader got to, so a restart neither resends nor skips lines."""

from __future__ import annotations

from pathlib import Path

from blackbox_agent.fsutil import read_text_or_none, write_private


class CursorStore:
    def __init__(self, path: Path) -> None:
        self._path = path
        self._last_saved: str | None = None

    def load(self) -> str | None:
        self._last_saved = read_text_or_none(self._path)
        return self._last_saved

    def save(self, cursor: str) -> None:
        if cursor == self._last_saved:
            return
        write_private(self._path, cursor + "\n", mode=0o600)
        self._last_saved = cursor
