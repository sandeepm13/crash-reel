"""Works out a log line's level: JSON field, then journal priority, then keywords."""

from __future__ import annotations

import json
import re
from typing import Literal

LogLevel = Literal["debug", "info", "warn", "error", "fatal"]
_RANK: dict[LogLevel, int] = {"debug": 0, "info": 1, "warn": 2, "error": 3, "fatal": 4}

# syslog priorities 0-7 (emerg..debug)
_PRIORITY: dict[int, LogLevel] = {
    0: "fatal",
    1: "fatal",
    2: "fatal",
    3: "error",
    4: "warn",
    5: "info",
    6: "info",
    7: "debug",
}

_NAMED: dict[str, LogLevel] = {
    "trace": "debug",
    "debug": "debug",
    "info": "info",
    "notice": "info",
    "warn": "warn",
    "warning": "warn",
    "error": "error",
    "err": "error",
    "fatal": "fatal",
    "critical": "fatal",
    "crit": "fatal",
    "panic": "fatal",
    "emerg": "fatal",
    "alert": "fatal",
}

# Case-sensitive on purpose: "ERROR" and "Error:" are levels, the word "error" inside a
# sentence often is not. Bracketed lowercase forms cover nginx ("[error]") and similar.
_KEYWORDS: list[tuple[LogLevel, re.Pattern[str]]] = [
    ("fatal", re.compile(r"\b(FATAL|PANIC|Fatal|CRITICAL)\b|\bpanic:|\[(crit|alert|emerg)\]")),
    ("error", re.compile(r"\b(ERROR|Error|Exception|Traceback|ERR)\b|\[error\]|\berror:")),
    ("warn", re.compile(r"\b(WARN|WARNING|Warning)\b|\[warn\]|\bwarning:")),
    ("debug", re.compile(r"\b(DEBUG|TRACE)\b|\[debug\]")),
]


def _from_json(line: str) -> LogLevel | None:
    if not line.startswith("{"):
        return None
    try:
        data = json.loads(line)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    value = data.get("level", data.get("severity", data.get("lvl")))
    if isinstance(value, bool):
        return None
    if isinstance(value, int):  # pino: 10 trace, 20 debug, 30 info, 40 warn, 50 error, 60 fatal
        return (
            "debug"
            if value < 30
            else "info"
            if value < 40
            else "warn"
            if value < 50
            else "error"
            if value < 60
            else "fatal"
        )
    if isinstance(value, str):
        return _NAMED.get(value.strip().lower())
    return None


def _from_keywords(line: str) -> LogLevel | None:
    for level, pattern in _KEYWORDS:
        if pattern.search(line):
            return level
    return None


def detect_level(line: str, priority: int | None = None) -> LogLevel:
    from_json = _from_json(line)
    if from_json:
        return from_json
    from_priority = _PRIORITY.get(priority) if priority is not None else None
    from_keywords = _from_keywords(line)
    # A service's stdout lands in the journal at "info" whatever it says, so keywords may
    # raise a 5-7 priority. A real warning-or-worse priority is trusted as is.
    if from_priority and _RANK[from_priority] >= _RANK["warn"]:
        return from_priority
    if from_keywords and (from_priority is None or _RANK[from_keywords] > _RANK[from_priority]):
        return from_keywords
    return from_priority or "info"
