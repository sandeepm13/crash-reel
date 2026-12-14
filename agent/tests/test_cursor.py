from pathlib import Path

from blackbox_agent.logs.cursor import CursorStore


def test_cursor_round_trip_survives_a_restart(tmp_path: Path) -> None:
    path = tmp_path / "state" / "cursor"
    assert CursorStore(path).load() is None
    first = CursorStore(path)
    first.save("s=abc;i=42")
    assert CursorStore(path).load() == "s=abc;i=42"


def test_cursor_skips_rewriting_an_unchanged_value(tmp_path: Path) -> None:
    path = tmp_path / "cursor"
    store = CursorStore(path)
    store.save("c1")
    mtime = path.stat().st_mtime_ns
    store.save("c1")
    assert path.stat().st_mtime_ns == mtime
    assert not list(tmp_path.glob(".*.tmp"))  # atomic write leaves no temp file
