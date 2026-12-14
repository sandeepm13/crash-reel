"""Runs read-only system commands with a timeout. Tests replace it with a fake."""

from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class CommandResult:
    returncode: int
    stdout: str
    stderr: str

    @property
    def ok(self) -> bool:
        return self.returncode == 0


class Runner(Protocol):
    def run(
        self, cmd: list[str], timeout: float = 5.0, stdin: str | None = None
    ) -> CommandResult: ...

    def which(self, name: str) -> str | None: ...


class SubprocessRunner:
    """Commands are lists, never shell strings, so nothing a log line contains can be executed."""

    def run(self, cmd: list[str], timeout: float = 5.0, stdin: str | None = None) -> CommandResult:
        try:
            proc = subprocess.run(
                cmd,
                input=stdin,
                stdin=None if stdin is not None else subprocess.DEVNULL,
                capture_output=True,
                text=True,
                errors="replace",
                timeout=timeout,
                check=False,
                env={
                    "LC_ALL": "C",
                    "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                },
            )
        except FileNotFoundError:
            return CommandResult(127, "", f"{cmd[0]}: not found")
        except subprocess.TimeoutExpired:
            return CommandResult(124, "", f"{cmd[0]}: timed out after {timeout}s")
        return CommandResult(proc.returncode, proc.stdout, proc.stderr)

    def which(self, name: str) -> str | None:
        return shutil.which(
            name, path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
        )
