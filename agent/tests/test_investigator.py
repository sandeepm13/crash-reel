from __future__ import annotations

import time
from datetime import datetime, timezone
from pathlib import Path

import jsonschema

from blackbox_agent.detectors import CrashEvent
from blackbox_agent.investigation.context import CheckContext, CheckOutput
from blackbox_agent.investigation.investigator import CHECKS, build_bundle, run_checks
from conftest import FakeRunner, load_schema

CRASH = CrashEvent("service_failed", "api.service", "2026-03-01T14:10:00.000Z", exit_code=1)
SERVER = "65f0c0ffee0000000000a001"


def ctx() -> CheckContext:
    return CheckContext(
        crash=CRASH, runner=FakeRunner(), now=datetime.now(timezone.utc), ingest_host="localhost"
    )


def fine(_ctx: CheckContext) -> CheckOutput:
    return CheckOutput(ok=True, facts={"n": 1}, raw="DB_PASSWORD=hunter2 leaked in a log")


def broken(_ctx: CheckContext) -> CheckOutput:
    raise RuntimeError("command not found")


def slow(_ctx: CheckContext) -> CheckOutput:
    time.sleep(1.0)
    return CheckOutput(ok=True)


def test_the_checklist_matches_the_shared_enum() -> None:
    enum = load_schema("evidence-bundle")["properties"]["checks"]["items"]["properties"]["id"][
        "enum"
    ]  # type: ignore[index]
    assert list(CHECKS) == enum


def test_failures_and_timeouts_are_recorded_without_stopping_others() -> None:
    started = time.monotonic()
    results = run_checks(ctx(), {"memory": fine, "disk": broken, "clock": slow}, check_timeout=0.3)
    assert time.monotonic() - started < 0.9  # did not wait for the slow check
    by_id = {r["id"]: r for r in results}
    assert by_id["memory"]["ok"] is True
    assert by_id["disk"] == {
        "id": "disk",
        "ok": False,
        "durationMs": by_id["disk"]["durationMs"],
        "facts": {},
        "raw": "",
        "error": "RuntimeError: command not found",
    }
    assert by_id["clock"]["error"] == "timed out after 0.3s"


def test_bundle_is_redacted_and_matches_the_schema() -> None:
    checks = {cid: fine for cid in CHECKS}
    bundle = build_bundle(SERVER, ctx(), checks)
    jsonschema.validate(bundle, load_schema("evidence-bundle"))
    assert "hunter2" not in str(bundle)
    assert bundle["crash"] == {
        "kind": "service_failed",
        "target": "api.service",
        "at": CRASH.at,
        "exitCode": 1,
    }


def test_real_checks_never_crash_the_bundle_even_off_linux(tmp_path: Path) -> None:
    """With no Linux tools at all, every check still reports (ok or error); the bundle is valid."""
    bundle = build_bundle(SERVER, ctx())
    jsonschema.validate(bundle, load_schema("evidence-bundle"))
    assert len(bundle["checks"]) == 14  # type: ignore[arg-type]
