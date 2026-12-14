"""Runs every check in parallel and assembles the evidence bundle (secrets masked)."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait

from blackbox_agent.clock import utc_now_iso
from blackbox_agent.investigation.checks_config import check_certificates, check_config
from blackbox_agent.investigation.checks_logs import (
    check_auth_log,
    check_kernel_log,
    check_recent_changes,
    check_service_logs,
    check_what_died,
)
from blackbox_agent.investigation.checks_system import (
    check_clock,
    check_cpu_load,
    check_disk,
    check_inodes,
    check_memory,
    check_network,
    check_ports,
)
from blackbox_agent.investigation.context import CheckContext, CheckOutput, trim_raw
from blackbox_agent.redact import redact_check

log = logging.getLogger(__name__)

CHECK_TIMEOUT_SECONDS = 5.0
TOTAL_TIMEOUT_SECONDS = 15.0

Check = Callable[[CheckContext], CheckOutput]

# The order matches the shared CheckId enum, so bundles read the same way every time.
CHECKS: dict[str, Check] = {
    "what_died": check_what_died,
    "kernel_log": check_kernel_log,
    "memory": check_memory,
    "disk": check_disk,
    "inodes": check_inodes,
    "cpu_load": check_cpu_load,
    "service_logs": check_service_logs,
    "recent_changes": check_recent_changes,
    "config_check": check_config,
    "ports": check_ports,
    "network": check_network,
    "certificates": check_certificates,
    "auth_log": check_auth_log,
    "clock": check_clock,
}


def _failed(check_id: str, duration_ms: int, error: str) -> dict[str, object]:
    return {
        "id": check_id,
        "ok": False,
        "durationMs": duration_ms,
        "facts": {},
        "raw": "",
        "error": error[:1000],
    }


def _timed(check: Check, ctx: CheckContext) -> tuple[CheckOutput, int]:
    started = time.monotonic()
    output = check(ctx)
    return output, int((time.monotonic() - started) * 1000)


def run_checks(
    ctx: CheckContext,
    checks: dict[str, Check] | None = None,
    check_timeout: float = CHECK_TIMEOUT_SECONDS,
    total_timeout: float = TOTAL_TIMEOUT_SECONDS,
) -> list[dict[str, object]]:
    """Each check gets its own deadline; a slow or broken check is recorded, never fatal."""
    checks = CHECKS if checks is None else checks
    started = time.monotonic()
    pool = ThreadPoolExecutor(max_workers=len(checks), thread_name_prefix="check")
    futures: dict[Future[tuple[CheckOutput, int]], str] = {
        pool.submit(_timed, fn, ctx): cid for cid, fn in checks.items()
    }
    results: dict[str, dict[str, object]] = {}
    pending = set(futures)
    while pending:
        elapsed = time.monotonic() - started
        budget = min(check_timeout, total_timeout) - elapsed
        if budget <= 0:
            break
        done, pending = wait(pending, timeout=budget, return_when=FIRST_COMPLETED)
        for future in done:
            check_id = futures[future]
            try:
                output, duration_ms = future.result()
                results[check_id] = {
                    "id": check_id,
                    "ok": output.ok,
                    "durationMs": duration_ms,
                    "facts": output.facts,
                    "raw": trim_raw(output.raw),
                }
            except Exception as exc:  # each check is isolated: report it and move on
                duration_ms = int((time.monotonic() - started) * 1000)
                results[check_id] = _failed(check_id, duration_ms, f"{type(exc).__name__}: {exc}")
    timeout_ms = int(check_timeout * 1000)
    for future in pending:
        check_id = futures[future]
        results[check_id] = _failed(check_id, timeout_ms, f"timed out after {check_timeout:g}s")
    # Don't wait for stuck checks: their threads finish (or not) in the background.
    pool.shutdown(wait=False, cancel_futures=True)
    return [redact_check(results[cid]) for cid in checks if cid in results]


def build_bundle(
    server_id: str, ctx: CheckContext, checks: dict[str, Check] | None = None
) -> dict[str, object]:
    started = time.monotonic()
    bundle_checks = run_checks(ctx, checks)
    log.info(
        "investigated %s (%s): %d checks, %d not ok, %.1f s",
        ctx.crash.target,
        ctx.crash.kind,
        len(bundle_checks),
        sum(1 for c in bundle_checks if not c["ok"]),
        time.monotonic() - started,
    )
    return {
        "serverId": server_id,
        "crash": ctx.crash.to_contract(),
        "checks": bundle_checks,
        "collectedAt": utc_now_iso(),
    }
