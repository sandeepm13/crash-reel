"""Command line: `blackbox-agent run` (the systemd service) and `--version`."""

from __future__ import annotations

import argparse
import logging
import signal
import sys
import threading

import httpx

from blackbox_agent import __version__
from blackbox_agent.config import ConfigError, load_settings
from blackbox_agent.enroll import EnrollError, ensure_enrolled
from blackbox_agent.runner import SubprocessRunner

log = logging.getLogger("blackbox_agent")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="blackbox-agent", description="Blackbox flight recorder agent"
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    parser.add_argument("--verbose", action="store_true", help="log debug messages")
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("run", help="enroll if needed, then record and send (what the service runs)")
    investigate = sub.add_parser(
        "investigate", help="run the crash checklist now for a unit or container"
    )
    investigate.add_argument(
        "--target", required=True, help="e.g. nginx.service or a container name"
    )
    investigate.add_argument(
        "--dry-run", action="store_true", help="print the evidence instead of sending it"
    )
    return parser


def make_client(ingest_url: str) -> httpx.Client:
    return httpx.Client(
        base_url=ingest_url,
        timeout=httpx.Timeout(10.0, connect=5.0),
        headers={"User-Agent": f"blackbox-agent/{__version__}"},
    )


def run() -> int:
    from blackbox_agent.agent import (
        Agent,
    )  # imported late: psutil sampling starts on import of Recorder

    try:
        settings = load_settings()
    except ConfigError as exc:
        log.error("configuration error: %s", exc)
        return 2
    client = make_client(settings.ingest_url)
    try:
        credentials = ensure_enrolled(settings, client)
    except EnrollError as exc:
        log.error("%s", exc)
        return 3
    except httpx.HTTPError as exc:
        log.error(
            "could not reach ingest at %s to enroll: %s", settings.ingest_url, type(exc).__name__
        )
        return 4

    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    Agent(settings, credentials, client, SubprocessRunner()).run(stop)
    return 0


def investigate(target: str, dry_run: bool) -> int:
    from blackbox_agent.cli_investigate import investigate_manually

    try:
        settings = load_settings()
    except ConfigError as exc:
        log.error("configuration error: %s", exc)
        return 2
    return investigate_manually(settings, make_client(settings.ingest_url), target, dry_run)


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(levelname)s %(name)s: %(message)s",  # journald adds the timestamp
        stream=sys.stderr,
    )
    # httpx logs every request at INFO: one line every 5 s would flood the journal.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    if args.command == "run":
        return run()
    if args.command == "investigate":
        return investigate(args.target, args.dry_run)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
