"""What every check receives: the crash, how to run commands, and where things live."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from types import ModuleType
from typing import Any

import psutil

from blackbox_agent.detectors import CrashEvent
from blackbox_agent.runner import Runner

RAW_MAX_BYTES = 4096


@dataclass(frozen=True)
class Paths:
    """System locations, overridable so tests can point checks at fixture files."""

    auth_log: Path = Path("/var/log/auth.log")
    apt_history: Path = Path("/var/log/apt/history.log")
    deploy_marker: Path = Path("/etc/blackbox/last-deploy")
    etc_dir: Path = Path("/etc")
    var_dir: Path = Path("/var")
    letsencrypt_live: Path = Path("/etc/letsencrypt/live")
    nginx_dir: Path = Path("/etc/nginx")
    nginx_bin: str = "/usr/sbin/nginx"


@dataclass(frozen=True)
class CheckContext:
    crash: CrashEvent
    runner: Runner
    now: datetime
    ingest_host: str
    usual_ports: tuple[int, ...] = ()
    ps: ModuleType | Any = psutil
    paths: Paths = field(default_factory=Paths)


@dataclass
class CheckOutput:
    """ok is False when the check found a problem; facts are what rules match on."""

    ok: bool
    facts: dict[str, str | int | float | bool] = field(default_factory=dict)
    raw: str = ""


def trim_raw(text: str, keep: str = "head") -> str:
    """Caps raw output at 4 KB (UTF-8 bytes). Logs keep their tail, where the crash is."""
    data = text.encode("utf-8")
    if len(data) <= RAW_MAX_BYTES:
        return text
    marker = "...[trimmed]\n" if keep == "tail" else "\n...[trimmed]"
    budget = RAW_MAX_BYTES - len(marker.encode("utf-8"))
    if keep == "tail":
        return marker + data[-budget:].decode("utf-8", "ignore")
    return data[:budget].decode("utf-8", "ignore") + marker


def is_unit(target: str) -> bool:
    return target.endswith((".service", ".scope", ".socket", ".timer"))
