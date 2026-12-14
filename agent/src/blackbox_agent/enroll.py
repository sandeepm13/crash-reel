"""One-time enrollment: trade the installer's token for a permanent API key."""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass

import httpx

from blackbox_agent import __version__
from blackbox_agent.config import Settings
from blackbox_agent.fsutil import read_text_or_none, write_private
from blackbox_agent.sysinfo import hostname, os_info

log = logging.getLogger(__name__)


class EnrollError(Exception):
    """Enrollment cannot succeed without a person acting (bad or used token, no token)."""


@dataclass(frozen=True)
class Credentials:
    server_id: str
    api_key: str


def load_credentials(settings: Settings) -> Credentials | None:
    api_key = read_text_or_none(settings.key_file)
    server_id = read_text_or_none(settings.server_id_file)
    if api_key and server_id:
        return Credentials(server_id=server_id, api_key=api_key)
    return None


def enroll(settings: Settings, client: httpx.Client) -> Credentials:
    token = read_text_or_none(settings.token_file)
    if not token:
        raise EnrollError(
            f"Not enrolled yet and no token in {settings.token_file}. "
            "Run the install command from the dashboard again."
        )
    body = {"token": token, "hostname": hostname(), "os": os_info(), "agentVersion": __version__}
    response = client.post("/v1/enroll", json=body)
    if response.status_code in (400, 401, 404, 410):
        raise EnrollError(
            "The enrollment token was rejected (expired, already used or wrong). "
            "Create a new install command in the dashboard."
        )
    response.raise_for_status()
    data = response.json()
    credentials = Credentials(server_id=str(data["serverId"]), api_key=str(data["apiKey"]))

    # Key first, server id second: load_credentials needs both, so a crash between the two
    # writes leaves the agent "not enrolled" rather than half-configured.
    write_private(settings.key_file, credentials.api_key + "\n")
    write_private(settings.server_id_file, credentials.server_id + "\n", mode=0o644)
    write_private(
        settings.enrolled_token_hash_file,
        hashlib.sha256(token.encode("utf-8")).hexdigest() + "\n",
        mode=0o644,
    )
    try:
        settings.token_file.unlink()
    except OSError:
        log.warning("could not delete the used enrollment token file %s", settings.token_file)
    log.info("enrolled as server %s", credentials.server_id)  # never log the key itself
    return credentials


def ensure_enrolled(settings: Settings, client: httpx.Client) -> Credentials:
    return load_credentials(settings) or enroll(settings, client)
