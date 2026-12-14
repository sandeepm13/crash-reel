from __future__ import annotations

import hashlib
import json
import os
import stat
import sys
from pathlib import Path

import httpx
import jsonschema
import pytest

from blackbox_agent.config import Settings
from blackbox_agent.enroll import EnrollError, ensure_enrolled, load_credentials
from conftest import load_schema

API_KEY = "bb_dGhpcy1pcy1hLWZha2Uta2V5LWZvci10ZXN0cw"


def client_answering(status: int, seen: list[dict[str, object]]) -> httpx.Client:
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        return httpx.Response(
            status, json={"serverId": "65f0c0ffee0000000000a001", "apiKey": API_KEY}
        )

    return httpx.Client(base_url="http://ingest.test", transport=httpx.MockTransport(handler))


def test_enrolls_once_saves_the_key_privately_and_deletes_the_token(settings: Settings) -> None:
    settings.token_file.parent.mkdir(parents=True)
    settings.token_file.write_text("Zq3vX9cJk2mN8pR4tW6yB1dF5hL7sA0e\n", encoding="utf-8")
    seen: list[dict[str, object]] = []

    creds = ensure_enrolled(settings, client_answering(200, seen))

    assert creds.api_key == API_KEY
    jsonschema.validate(seen[0], load_schema("enroll-request"))
    assert settings.key_file.read_text(encoding="utf-8").strip() == API_KEY
    assert not settings.token_file.exists()
    expected_hash = hashlib.sha256(b"Zq3vX9cJk2mN8pR4tW6yB1dF5hL7sA0e").hexdigest()
    assert settings.enrolled_token_hash_file.read_text(encoding="utf-8").strip() == expected_hash
    if sys.platform != "win32":
        assert stat.S_IMODE(os.stat(settings.key_file).st_mode) == 0o600

    # A second start reuses the saved key and makes no request.
    assert ensure_enrolled(settings, client_answering(500, seen)) == creds
    assert len(seen) == 1


def test_rejected_token_is_a_clear_error(settings: Settings) -> None:
    settings.token_file.parent.mkdir(parents=True)
    settings.token_file.write_text("used-token-used-token-used", encoding="utf-8")
    with pytest.raises(EnrollError, match="expired, already used or wrong"):
        ensure_enrolled(settings, client_answering(401, []))
    assert load_credentials(settings) is None


def test_no_token_and_no_key_tells_the_user_what_to_do(settings: Settings) -> None:
    with pytest.raises(EnrollError, match="install command"):
        ensure_enrolled(settings, client_answering(200, []))


def test_key_is_never_logged(settings: Settings, caplog: pytest.LogCaptureFixture) -> None:
    settings.token_file.parent.mkdir(parents=True)
    settings.token_file.write_text("Zq3vX9cJk2mN8pR4tW6yB1dF5hL7sA0e", encoding="utf-8")
    caplog.set_level("DEBUG")
    ensure_enrolled(settings, client_answering(200, []))
    assert API_KEY not in caplog.text


def test_settings_paths(tmp_path: Path) -> None:
    s = Settings(ingest_url="http://x", key_file=tmp_path / "api-key")
    assert s.token_file == tmp_path / "enroll-token"
