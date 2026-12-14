"""What the agent reports about the host at enrollment."""

from __future__ import annotations

import platform
import socket
from pathlib import Path


def parse_os_release(text: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in text.splitlines():
        key, sep, value = line.partition("=")
        if sep:
            values[key.strip()] = value.strip().strip('"')
    return values


def os_info(os_release: Path = Path("/etc/os-release")) -> dict[str, str]:
    try:
        release = parse_os_release(os_release.read_text(encoding="utf-8"))
    except OSError:
        release = {}
    return {
        "name": release.get("NAME", platform.system())[:100] or "unknown",
        "version": release.get("VERSION_ID", "")[:100],
        "kernel": platform.release()[:200],
    }


def hostname() -> str:
    return socket.gethostname()[:255] or "unknown"
