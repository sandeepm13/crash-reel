from __future__ import annotations

from types import SimpleNamespace

import jsonschema

from blackbox_agent.recorder import Recorder
from conftest import load_schema

T = "2026-03-01T14:00:05.000Z"


class FakePs:
    def __init__(self) -> None:
        self.recv = 10_240

    def cpu_percent(self, interval: None = None) -> float:
        return 12.345

    def virtual_memory(self) -> SimpleNamespace:
        return SimpleNamespace(percent=61.25)

    def swap_memory(self) -> SimpleNamespace:
        return SimpleNamespace(percent=0.0)

    def disk_usage(self, path: str) -> SimpleNamespace:
        return SimpleNamespace(percent=47.9)

    def getloadavg(self) -> tuple[float, float, float]:
        return (0.456, 0.3, 0.2)

    def net_io_counters(self, pernic: bool) -> dict[str, SimpleNamespace]:
        self.recv += 2048
        return {
            "eth0": SimpleNamespace(bytes_recv=self.recv, bytes_sent=0),
            "lo": SimpleNamespace(bytes_recv=10**9, bytes_sent=10**9),
        }

    def process_iter(self, attrs: list[str]) -> list[SimpleNamespace]:
        rows = [
            {
                "pid": n,
                "name": f"p{n}",
                "cpu_percent": 1.0,
                "memory_info": SimpleNamespace(rss=n * 1024 * 1024),
            }
            for n in range(1, 15)
        ]
        rows.append(
            {"pid": 99, "name": None, "cpu_percent": None, "memory_info": None}
        )  # access denied
        return [SimpleNamespace(info=r) for r in rows]


def test_metrics_point_and_network_delta() -> None:
    recorder = Recorder(FakePs())
    first = recorder.sample_metrics(T)
    second = recorder.sample_metrics(T)
    assert first["netInKb"] == 0.0  # no baseline yet
    assert second["netInKb"] == 2.0  # 2048 bytes since the last tick, loopback ignored
    assert second["cpu"] == 12.3 and second["load1"] == 0.46


def test_top_ten_processes_by_memory() -> None:
    snapshot = Recorder(FakePs()).sample_processes(T)
    top = snapshot["top"]
    assert len(top) == 10  # type: ignore[arg-type]
    assert top[0] == {"name": "p14", "pid": 14, "cpu": 1.0, "memMb": 14.0}  # type: ignore[index]


def test_samples_fit_the_batch_schema() -> None:
    recorder = Recorder(FakePs())
    body = {
        "serverId": "65f0c0ffee0000000000a001",
        "sentAt": T,
        "metrics": [recorder.sample_metrics(T)],
        "processes": [recorder.sample_processes(T)],
        "logs": [],
    }
    jsonschema.validate(body, load_schema("batch"))
