from __future__ import annotations

import gzip
import json
import time

import httpx
import jsonschema

from blackbox_agent.agent import Agent
from blackbox_agent.config import Settings
from blackbox_agent.enroll import Credentials
from conftest import FakeRunner, load_schema

SERVER = "65f0c0ffee0000000000a001"


def journal_line(unit: str, message: str, micros: int) -> str:
    return json.dumps(
        {
            "__CURSOR": f"c{micros}",
            "__REALTIME_TIMESTAMP": str(micros),
            "_TRANSPORT": "journal",
            "_PID": "1",
            "UNIT": unit,
            "MESSAGE": message,
        }
    )


def make_agent(settings: Settings, posted: list[tuple[str, dict[str, object]]]) -> Agent:
    def handler(request: httpx.Request) -> httpx.Response:
        posted.append((request.url.path, json.loads(gzip.decompress(request.content))))
        return httpx.Response(202)

    client = httpx.Client(base_url="http://ingest.test", transport=httpx.MockTransport(handler))
    return Agent(
        settings, Credentials(SERVER, "bb_test_key_0000000000000000"), client, FakeRunner()
    )


def wait_for(condition, timeout: float = 15.0) -> None:  # type: ignore[no-untyped-def]
    deadline = time.monotonic() + timeout
    while not condition() and time.monotonic() < deadline:
        time.sleep(0.05)


def test_a_crash_in_the_journal_becomes_one_evidence_bundle(settings: Settings) -> None:
    posted: list[tuple[str, dict[str, object]]] = []
    agent = make_agent(settings, posted)
    now = int(time.time() * 1_000_000)
    agent.journal.handle_lines(
        [
            journal_line(
                "test.service", "test.service: Main process exited, code=killed, status=9/KILL", now
            ),
            journal_line("test.service", "test.service: Failed with result 'signal'.", now + 1000),
            # systemd restarts it and it dies again a second later: same story, no second bundle
            journal_line(
                "test.service", "test.service: Failed with result 'signal'.", now + 1_000_000
            ),
        ]
    )
    wait_for(lambda: len(agent.sender) == 1)
    started = time.monotonic()
    agent.sender.send_ready()
    evidence = [body for path, body in posted if path == "/v1/evidence"]
    assert len(evidence) == 1
    jsonschema.validate(evidence[0], load_schema("evidence-bundle"))
    assert evidence[0]["crash"]["target"] == "test.service"  # type: ignore[index]
    assert evidence[0]["crash"]["signal"] == "SIGKILL"  # type: ignore[index]
    assert len(evidence[0]["checks"]) == 14  # type: ignore[arg-type]
    assert time.monotonic() - started < 15


def test_old_crashes_replayed_after_a_restart_are_ignored(settings: Settings) -> None:
    agent = make_agent(settings, [])
    an_hour_ago = int((time.time() - 3600) * 1_000_000)
    agent.journal.handle_lines(
        [journal_line("old.service", "old.service: Failed with result 'exit-code'.", an_hour_ago)]
    )
    time.sleep(0.2)
    assert len(agent.sender) == 0
