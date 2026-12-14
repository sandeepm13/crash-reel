from __future__ import annotations

import io
from pathlib import Path

import pytest

import blackbox_agent.logs.journal as journal_module
from blackbox_agent.logs.cursor import CursorStore
from blackbox_agent.logs.journal import JournalEntry, JournalFollower, journal_command, parse_entry
from conftest import FIXTURES

LINES = (FIXTURES / "journal.jsonl").read_text(encoding="utf-8").splitlines()


def test_parse_entry_maps_source_level_time_and_cursor() -> None:
    entry = parse_entry(LINES[1])
    assert entry is not None
    assert entry.source == "crashlab.service"
    assert entry.level == "error"
    assert entry.t == "2026-03-01T14:00:01.000Z"
    assert entry.cursor == "s=abc;i=2"


def test_parse_entry_sources() -> None:
    kernel, container = parse_entry(LINES[2]), parse_entry(LINES[3])
    assert kernel is not None and kernel.source == "kernel" and kernel.level == "error"
    assert container is not None and container.source == "redis-cache"


def test_parse_entry_handles_binary_messages_and_garbage() -> None:
    binary = parse_entry(LINES[4])
    assert binary is not None and binary.line.startswith("hi")
    assert parse_entry(LINES[5]) is None
    assert parse_entry('{"MESSAGE":"no time"}') is None


def test_json_level_inside_message() -> None:
    entry = parse_entry(LINES[6])
    assert entry is not None and entry.level == "error"


def test_journal_command_resumes_after_the_saved_cursor() -> None:
    assert "--after-cursor=s=abc;i=9" in journal_command("s=abc;i=9")
    assert "--lines=0" in journal_command(None)


def test_follower_queues_entries_and_calls_listeners(tmp_path: Path) -> None:
    follower = JournalFollower(CursorStore(tmp_path / "cursor"))
    seen: list[JournalEntry] = []
    follower.add_listener(seen.append)
    follower.add_listener(lambda _e: (_ for _ in ()).throw(RuntimeError("broken detector")))
    follower.handle_lines(LINES)
    drained = follower.drain(limit=100)
    assert len(drained) == 6
    assert seen == drained  # a failing listener does not stop the others or the queue
    assert follower.drain(limit=100) == []


def test_follower_restarts_journalctl_from_the_last_cursor(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(journal_module, "RESTART_DELAY_SECONDS", 0.0)
    store = CursorStore(tmp_path / "cursor")
    store.save("s=abc;i=0")
    commands: list[list[str]] = []
    follower: JournalFollower

    class FakeProc:
        """Prints two entries and exits, as journalctl would if it crashed."""

        returncode = 1

        def __init__(self, cmd: list[str]) -> None:
            commands.append(cmd)
            self.stdout = io.StringIO("\n".join(LINES[:2]) + "\n")

        def wait(self) -> int:
            if len(commands) >= 2:
                follower.stop()
            return 1

        def poll(self) -> int:
            return 1

        def terminate(self) -> None:
            pass

    follower = JournalFollower(store, process_factory=FakeProc)  # type: ignore[arg-type]
    follower.start()
    follower.join(timeout=5)
    assert commands[0][-1] == "--after-cursor=s=abc;i=0"
    assert commands[1][-1] == "--after-cursor=s=abc;i=2"
