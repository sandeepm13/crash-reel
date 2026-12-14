"""`blackbox-agent investigate --target <unit>`: run the checklist by hand (a manual crash)."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from urllib.parse import urlparse

import httpx

from blackbox_agent.clock import utc_now_iso
from blackbox_agent.config import Settings
from blackbox_agent.detectors import CrashEvent
from blackbox_agent.enroll import load_credentials
from blackbox_agent.investigation.context import CheckContext
from blackbox_agent.investigation.investigator import build_bundle
from blackbox_agent.runner import SubprocessRunner
from blackbox_agent.sender import Outgoing, Sender

SEND_TIMEOUT_SECONDS = 20.0


def investigate_manually(
    settings: Settings, client: httpx.Client, target: str, dry_run: bool
) -> int:
    credentials = load_credentials(settings)
    server_id = credentials.server_id if credentials else "000000000000000000000000"
    if credentials is None and not dry_run:
        print(
            "This server is not enrolled (or run me with sudo). "
            "Use --dry-run to only print the bundle."
        )
        return 3
    ctx = CheckContext(
        crash=CrashEvent("manual", target, utc_now_iso()),
        runner=SubprocessRunner(),
        now=datetime.now(timezone.utc),
        ingest_host=urlparse(settings.ingest_url).hostname or "",
    )
    bundle = build_bundle(server_id, ctx)
    if dry_run:
        print(json.dumps(bundle, indent=2))
        return 0
    assert credentials is not None
    sender = Sender(client, credentials.api_key)
    sender.enqueue(Outgoing("/v1/evidence", bundle, priority=True))
    sender.flush(SEND_TIMEOUT_SECONDS)
    if len(sender):
        print("Could not deliver the evidence to ingest; see the log above.")
        return 4
    print(f"Evidence for {target} sent.")
    return 0
