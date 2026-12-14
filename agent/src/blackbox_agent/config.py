"""Agent settings. Only ingest URL and key file are required; the rest is discovered."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

import yaml

DEFAULT_CONFIG_PATH = Path("/etc/blackbox/agent.yaml")
DEFAULT_KEY_FILE = Path("/etc/blackbox/api-key")
DEFAULT_STATE_DIR = Path("/var/lib/blackbox-agent")


class ConfigError(Exception):
    """A setting is missing or wrong. The message names it and says how to fix it."""


@dataclass(frozen=True)
class Settings:
    ingest_url: str
    key_file: Path
    state_dir: Path = DEFAULT_STATE_DIR
    extra_logs: tuple[str, ...] = field(default_factory=tuple)

    @property
    def config_dir(self) -> Path:
        return self.key_file.parent

    @property
    def token_file(self) -> Path:
        """Written by install.sh, read once at enrollment, then deleted."""
        return self.config_dir / "enroll-token"

    @property
    def server_id_file(self) -> Path:
        return self.config_dir / "server-id"

    @property
    def enrolled_token_hash_file(self) -> Path:
        """SHA-256 of the enrollment token, so the installer can tell a new token from a re-run."""
        return self.config_dir / "enrolled-token.sha256"

    @property
    def cursor_file(self) -> Path:
        return self.state_dir / "cursor"


def _read_yaml(path: Path) -> dict[str, object]:
    if not path.exists():
        return {}
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError as exc:
        raise ConfigError(f"{path} is not valid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise ConfigError(f"{path} must be a YAML mapping (key: value lines)")
    return data


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    """Environment variables win over agent.yaml, so a systemd drop-in can override one setting."""
    env = os.environ if env is None else env
    config_path = Path(env.get("BLACKBOX_CONFIG", str(DEFAULT_CONFIG_PATH)))
    data = _read_yaml(config_path)

    ingest_url = str(env.get("BLACKBOX_INGEST_URL") or data.get("ingest_url") or "").rstrip("/")
    if not ingest_url:
        raise ConfigError(
            f"ingest_url is not set: add it to {config_path} or set BLACKBOX_INGEST_URL"
        )
    if not ingest_url.startswith(("https://", "http://")):
        raise ConfigError("ingest_url must start with https:// (or http:// for local testing)")

    key_file = Path(str(env.get("BLACKBOX_KEY_FILE") or data.get("key_file") or DEFAULT_KEY_FILE))
    state_dir = Path(
        str(env.get("BLACKBOX_STATE_DIR") or data.get("state_dir") or DEFAULT_STATE_DIR)
    )

    extra_logs = data.get("extra_logs") or []
    if not isinstance(extra_logs, list) or not all(isinstance(p, str) for p in extra_logs):
        raise ConfigError("extra_logs must be a list of file paths")

    return Settings(
        ingest_url=ingest_url,
        key_file=key_file,
        state_dir=state_dir,
        extra_logs=tuple(extra_logs),
    )
