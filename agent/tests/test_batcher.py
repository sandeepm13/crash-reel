import jsonschema

from blackbox_agent.batcher import MAX_LOG_LINES, MAX_PENDING_LOG_LINES, BatchBuilder
from conftest import load_schema

SERVER = "65f0c0ffee0000000000a001"
T = "2026-03-01T14:00:05.000Z"
METRIC = {
    "t": T,
    "cpu": 1.0,
    "memUsedPct": 50.0,
    "swapUsedPct": 0.0,
    "diskUsedPct": 40.0,
    "load1": 0.1,
    "netInKb": 0.0,
    "netOutKb": 0.0,
}


def test_empty_builder_builds_nothing() -> None:
    assert BatchBuilder().build(SERVER, T) is None


def test_built_batch_matches_the_shared_schema() -> None:
    builder = BatchBuilder()
    builder.add_metrics(METRIC)
    builder.add_processes({"t": T, "top": [{"name": "node", "pid": 1, "cpu": 2.0, "memMb": 30.0}]})
    builder.add_log(T, "crashlab.service", "error", "x" * 5000, cursor="c1")
    built = builder.build(SERVER, T)
    assert built is not None
    jsonschema.validate(built.body, load_schema("batch"))
    assert built.cursor == "c1"
    assert len(built.body["logs"][0]["line"]) == 4000  # type: ignore[index]


def test_more_lines_than_one_batch_carry_over_with_the_right_cursor() -> None:
    builder = BatchBuilder()
    for i in range(MAX_LOG_LINES + 10):
        builder.add_log(T, "s", "info", f"line {i}", cursor=f"c{i}")
    first = builder.build(SERVER, T)
    second = builder.build(SERVER, T)
    assert first is not None and second is not None
    assert len(first.body["logs"]) == MAX_LOG_LINES  # type: ignore[arg-type]
    assert first.cursor == f"c{MAX_LOG_LINES - 1}"
    assert len(second.body["logs"]) == 10  # type: ignore[arg-type]
    assert second.cursor == f"c{MAX_LOG_LINES + 9}"


def test_file_lines_keep_the_last_journal_cursor() -> None:
    builder = BatchBuilder()
    builder.add_log(T, "journal", "info", "a", cursor="c7")
    builder.add_log(T, "nginx/error.log", "error", "b")
    built = builder.build(SERVER, T)
    assert built is not None and built.cursor == "c7"


def test_backlog_is_bounded_and_drops_oldest() -> None:
    builder = BatchBuilder()
    for i in range(MAX_PENDING_LOG_LINES + 5):
        builder.add_log(T, "s", "info", f"line {i}")
    assert builder.pending_logs == MAX_PENDING_LOG_LINES
    assert builder.dropped_lines == 5
    built = builder.build(SERVER, T)
    assert built is not None and built.body["logs"][0]["line"] == "line 5"  # type: ignore[index]
