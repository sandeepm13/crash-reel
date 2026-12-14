import pytest

from blackbox_agent.logs.levels import detect_level


@pytest.mark.parametrize(
    ("line", "priority", "expected"),
    [
        ('{"level":"warn","msg":"slow"}', None, "warn"),
        ('{"level":50,"msg":"pino error"}', 6, "error"),
        ('{"level":60}', None, "fatal"),
        ('{"severity":"CRITICAL"}', None, "fatal"),
        ("kernel: Out of memory", 3, "error"),
        ("disk is almost full", 4, "warn"),
        ("plain line", 6, "info"),
        ("debug details", 7, "debug"),
        ("Error: connect ECONNREFUSED", 6, "error"),  # stdout lands at info; the keyword wins
        ("FATAL ERROR: heap out of memory", 6, "fatal"),
        ("panic: runtime error: index out of range", None, "fatal"),
        ("2026/03/01 14:00:00 [error] 123#0: *1 connect() failed", None, "error"),
        ("2026/03/01 14:00:00 [warn] 123#0: low disk", None, "warn"),
        ("WARNING: deprecated flag", None, "warn"),
        ("0 errors found", None, "info"),  # the word inside a sentence is not a level
        ("{not json", None, "info"),
        ('{"level": true}', None, "info"),
        ("just text", None, "info"),
    ],
)
def test_detect_level(line: str, priority: int | None, expected: str) -> None:
    assert detect_level(line, priority) == expected


def test_real_warning_priority_is_not_lowered_by_keywords() -> None:
    assert detect_level("DEBUG: but priority says crit", 2) == "fatal"
