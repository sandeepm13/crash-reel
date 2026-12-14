from pathlib import Path

import pytest

from blackbox_agent.config import ConfigError, load_settings


def test_reads_yaml_and_lets_env_override(tmp_path: Path) -> None:
    config = tmp_path / "agent.yaml"
    config.write_text(
        "ingest_url: https://ingest.example.com/\nextra_logs:\n  - /srv/app.log\n", encoding="utf-8"
    )
    s = load_settings({"BLACKBOX_CONFIG": str(config)})
    assert s.ingest_url == "https://ingest.example.com"
    assert s.extra_logs == ("/srv/app.log",)
    s2 = load_settings(
        {"BLACKBOX_CONFIG": str(config), "BLACKBOX_INGEST_URL": "http://localhost:4100"}
    )
    assert s2.ingest_url == "http://localhost:4100"


def test_missing_ingest_url_names_the_setting(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="ingest_url is not set"):
        load_settings({"BLACKBOX_CONFIG": str(tmp_path / "none.yaml")})


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("ingest_url: ftp://x\n", "must start with https://"),
        ("ingest_url: https://x\nextra_logs: /one/path\n", "extra_logs must be a list"),
        ("- just\n- a list\n", "must be a YAML mapping"),
        ("ingest_url: [unclosed\n", "not valid YAML"),
    ],
)
def test_bad_values_are_explained(tmp_path: Path, text: str, message: str) -> None:
    config = tmp_path / "agent.yaml"
    config.write_text(text, encoding="utf-8")
    with pytest.raises(ConfigError, match=message):
        load_settings({"BLACKBOX_CONFIG": str(config)})
