from __future__ import annotations

import json

from blackbox_agent.detectors import CrashDetector, CrashEvent, Debouncer
from blackbox_agent.logs.journal import JournalEntry, parse_entry
from conftest import FIXTURES


def entry(fields: dict[str, object]) -> JournalEntry:
    base = {"__REALTIME_TIMESTAMP": "1772373600000000", "__CURSOR": "c", **fields}
    parsed = parse_entry(json.dumps(base))
    assert parsed is not None
    return parsed


def feed_all(lines: list[JournalEntry]) -> list[CrashEvent]:
    detector = CrashDetector()
    return [event for e in lines if (event := detector.feed(e))]


def systemd(unit: str, message: str) -> JournalEntry:
    return entry({"_TRANSPORT": "journal", "_PID": "1", "UNIT": unit, "MESSAGE": message})


def test_service_failed_carries_the_exit_code() -> None:
    events = feed_all(
        [
            systemd(
                "api.service", "api.service: Main process exited, code=exited, status=1/FAILURE"
            ),
            systemd("api.service", "api.service: Failed with result 'exit-code'."),
        ]
    )
    assert events == [CrashEvent("service_failed", "api.service", events[0].at, exit_code=1)]


def test_killed_service_carries_the_signal() -> None:
    events = feed_all(
        [
            systemd(
                "test.service", "test.service: Main process exited, code=killed, status=9/KILL"
            ),
            systemd("test.service", "test.service: Failed with result 'signal'."),
        ]
    )
    assert (
        events[0].kind == "service_failed"
        and events[0].signal == "SIGKILL"
        and events[0].exit_code is None
    )


def test_older_systemd_wording() -> None:
    events = feed_all([systemd("old.service", "Unit old.service entered failed state.")])
    assert events[0].target == "old.service"


def test_oom_kill_is_attributed_to_the_unit_through_its_cgroup() -> None:
    lines = [
        parse_entry(raw) for raw in (FIXTURES / "oom" / "journal.jsonl").read_text().splitlines()
    ]
    events = feed_all([e for e in lines if e])
    # The kernel kill and systemd's "Failed with result 'oom-kill'" name the same target,
    # so the debouncer will turn them into one investigation.
    assert [(e.kind, e.target) for e in events] == [
        ("oom_kill", "crashlab.service"),
        ("oom_kill", "crashlab.service"),
    ]
    assert events[0].process == "node" and events[0].pid == 4121 and events[0].signal == "SIGKILL"


def test_oom_kill_without_cgroup_uses_the_process_name() -> None:
    kernel = entry(
        {
            "_TRANSPORT": "kernel",
            "MESSAGE": "Out of memory: Killed process 77 (python3) total-vm:1kB",
        }
    )
    assert feed_all([kernel]) == [
        CrashEvent("oom_kill", "python3", kernel.t, signal="SIGKILL", process="python3", pid=77)
    ]


def test_container_exits() -> None:
    podman = entry(
        {
            "PODMAN_EVENT": "died",
            "PODMAN_NAME": "web",
            "PODMAN_EXIT_CODE": "137",
            "MESSAGE": "container died",
        }
    )
    generic = entry(
        {
            "SYSLOG_IDENTIFIER": "dockerd",
            "MESSAGE": "container die exitCode=2 image=app:1 name=worker",
        }
    )
    clean = entry(
        {"SYSLOG_IDENTIFIER": "dockerd", "MESSAGE": "container die exitCode=0 image=app:1 name=job"}
    )
    events = feed_all([podman, generic, clean])
    assert [(e.kind, e.target, e.exit_code) for e in events] == [
        ("container_exit", "web", 137),
        ("container_exit", "worker", 2),
    ]


def test_ordinary_lines_are_not_crashes() -> None:
    assert (
        feed_all(
            [
                systemd("nginx.service", "Started nginx.service - A high performance web server."),
                entry({"_TRANSPORT": "kernel", "MESSAGE": "eth0: link up"}),
                entry(
                    {"SYSLOG_IDENTIFIER": "app", "MESSAGE": "Out of memory? no, just a log line"}
                ),
            ]
        )
        == []
    )


def test_debounce_one_investigation_per_target_per_two_minutes() -> None:
    now = [0.0]
    debouncer = Debouncer(clock=lambda: now[0])
    assert debouncer.allow("a.service")
    assert not debouncer.allow("a.service")
    assert debouncer.allow("b.service")
    now[0] = 119.0
    assert not debouncer.allow("a.service")
    now[0] = 121.0
    assert debouncer.allow("a.service")
