"""Time helpers: UTC ISO-8601 with milliseconds, the only format the contracts accept."""

from __future__ import annotations

from datetime import datetime, timezone


def utc_now_iso() -> str:
    return to_iso(datetime.now(timezone.utc))


def to_iso(when: datetime) -> str:
    when = when.astimezone(timezone.utc)
    return when.strftime("%Y-%m-%dT%H:%M:%S.") + f"{when.microsecond // 1000:03d}Z"
