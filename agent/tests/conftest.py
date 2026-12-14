from __future__ import annotations

import json
from pathlib import Path

import pytest

from blackbox_agent.config import Settings
from blackbox_agent.runner import CommandResult

SCHEMAS = Path(__file__).resolve().parents[1] / "schemas"
FIXTURES = Path(__file__).resolve().parent / "fixtures"


class FakeRunner:
    """Answers commands from a dict keyed by the command's first words."""

    def __init__(
        self,
        outputs: dict[str, CommandResult] | None = None,
        binaries: dict[str, str] | None = None,
    ):
        self.outputs = outputs or {}
        self.binaries = binaries or {}
        self.calls: list[list[str]] = []

    def run(self, cmd: list[str], timeout: float = 5.0, stdin: str | None = None) -> CommandResult:
        self.calls.append(cmd)
        for prefix, result in self.outputs.items():
            if " ".join(cmd).startswith(prefix):
                return result
        return CommandResult(127, "", "not found")

    def which(self, name: str) -> str | None:
        return self.binaries.get(name)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        ingest_url="http://ingest.test",
        key_file=tmp_path / "etc" / "api-key",
        state_dir=tmp_path / "state",
    )


def load_schema(name: str) -> dict[str, object]:
    return json.loads((SCHEMAS / f"{name}.schema.json").read_text(encoding="utf-8"))
