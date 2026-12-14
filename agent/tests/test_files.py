import os
from pathlib import Path

from blackbox_agent.logs.files import FileTailer, source_for


def append(path: Path, text: str) -> None:
    with open(path, "a", encoding="utf-8", newline="") as f:
        f.write(text)


def test_starts_at_the_end_and_reads_only_new_lines(tmp_path: Path) -> None:
    log = tmp_path / "app.log"
    log.write_text("old history\n", encoding="utf-8")
    tailer = FileTailer([str(log)])
    assert tailer.poll() == []
    append(log, "one\ntwo\n")
    assert [line for _, line in tailer.poll()] == ["one", "two"]
    assert tailer.poll() == []


def test_holds_a_partial_line_until_it_ends(tmp_path: Path) -> None:
    log = tmp_path / "app.log"
    log.write_text("", encoding="utf-8")
    tailer = FileTailer([str(log)])
    tailer.poll()
    append(log, "half")
    assert tailer.poll() == []
    append(log, " done\r\n")
    assert [line for _, line in tailer.poll()] == ["half done"]


def test_rename_rotation_finishes_the_old_file_then_follows_the_new(tmp_path: Path) -> None:
    log = tmp_path / "app.log"
    log.write_text("", encoding="utf-8")
    tailer = FileTailer([str(log)])
    tailer.poll()
    append(log, "before rotate\nlast old line\n")
    os.replace(log, tmp_path / "app.log.1")  # what logrotate does
    log.write_text("first new line\n", encoding="utf-8")
    assert [line for _, line in tailer.poll()] == [
        "before rotate",
        "last old line",
        "first new line",
    ]


def test_copytruncate_rotation_starts_over(tmp_path: Path) -> None:
    log = tmp_path / "app.log"
    log.write_text("", encoding="utf-8")
    tailer = FileTailer([str(log)])
    tailer.poll()
    append(log, "a long line before truncation\n")
    tailer.poll()
    log.write_text("short\n", encoding="utf-8")
    assert [line for _, line in tailer.poll()] == ["short"]


def test_missing_files_are_skipped_until_they_appear(tmp_path: Path) -> None:
    log = tmp_path / "later.log"
    tailer = FileTailer([str(log)])
    assert tailer.poll() == []
    log.write_text("", encoding="utf-8")
    tailer.poll()
    append(log, "hello\n")
    assert [line for _, line in tailer.poll()] == ["hello"]


def test_source_names() -> None:
    assert source_for("/var/log/nginx/error.log") == "nginx/error.log"
    assert source_for("/var/log/syslog") == "syslog"
