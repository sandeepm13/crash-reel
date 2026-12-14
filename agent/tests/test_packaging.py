from pathlib import Path

AGENT = Path(__file__).resolve().parents[1]
RULE = "blackbox-agent ALL=(root) NOPASSWD: /usr/sbin/nginx -t"


def test_sudoers_allows_only_nginx_config_test() -> None:
    lines = [
        ln.strip()
        for ln in (AGENT / "packaging" / "sudoers.d" / "blackbox-agent")
        .read_text(encoding="utf-8")
        .splitlines()
        if ln.strip() and not ln.startswith("#")
    ]
    assert lines == [RULE]


def test_installer_embeds_the_same_rule_and_checks_it_with_visudo() -> None:
    script = (AGENT / "install.sh").read_text(encoding="utf-8")
    assert RULE in script
    assert "visudo -cf" in script
    assert "\r\n" not in script  # CRLF would break bash on the server
