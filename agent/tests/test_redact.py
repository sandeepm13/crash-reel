import pytest

from blackbox_agent.redact import MASK, redact_check, redact_text

SECRETS = [
    ("DATABASE_URL=postgres://app:S3cr3t!pass@db.internal:5432/app", "S3cr3t!pass"),
    ("mongodb+srv://admin:hunter2hunter2@cluster0.ab12c.mongodb.net/prod", "hunter2hunter2"),
    ("redis://default:r3disPassw0rd@10.0.0.5:6379", "r3disPassw0rd"),
    (
        "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dGhpc2lzYXNpZw",
        "eyJhbGciOiJIUzI1NiJ9",
    ),
    ("curl -H 'Authorization: Basic YWRtaW46cGFzc3dvcmQxMjM='", "YWRtaW46cGFzc3dvcmQxMjM="),
    ('{"user":"bob","password":"correct horse battery"}', "correct horse battery"),
    ("password: myS3cretPass", "myS3cretPass"),
    ("DB_PASSWORD=Pa55w0rd!", "Pa55w0rd!"),
    (
        "STRIPE_SECRET_KEY=sk_" + "live_51HxYzAbCdEfGhIjKlMnOpQr",
        "sk_" + "live_51HxYzAbCdEfGhIjKlMnOpQr",
    ),
    ("aws_access_key_id = AKIAIOSFODNN7EXAMPLE", "AKIAIOSFODNN7EXAMPLE"),
    (
        "token ghp_1234567890abcdefghijklmnopqrstuvwxyzAB",
        "ghp_1234567890abcdefghijklmnopqrstuvwxyzAB",
    ),
    ("SLACK=xoxb-1234567890-abcdefghijkl", "xoxb-1234567890-abcdefghijkl"),
    ("ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345", "sk-ant-api03"),
    (
        "X-API-Key: bb_dGhpcy1pcy1hLWZha2Uta2V5LWZvci10ZXN0cw",
        "bb_dGhpcy1pcy1hLWZha2Uta2V5LWZvci10ZXN0cw",
    ),
    ("node app.js --api-key=abc123def456ghi789", "abc123def456ghi789"),
    ("mysqld --password hunter22", "hunter22"),
    ("webhook_url=https://discord.com/api/webhooks/1234/abcDEF_token", "abcDEF_token"),
    ("posting to https://hooks.slack.com/services/T000/B000/XXXXsecret", "XXXXsecret"),
    ("client_secret: 'q8Wn2-xYz.secret'", "q8Wn2-xYz.secret"),
    (
        "google key AIzaSyA1234567890abcdefghijklmnopqrstuv",
        "AIzaSyA1234567890abcdefghijklmnopqrstuv",
    ),
    (
        "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA7\nabc\n-----END RSA PRIVATE KEY-----",
        "MIIEpAIBAAKCAQEA7",
    ),
    (
        "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA (cut off by 4 KB limit",
        "b3BlbnNzaC1rZXktdjEAAAAA",
    ),
]

SAFE = [
    "Out of memory: Killed process 4121 (node) total-vm:1845220kB, anon-rss:1601234kB",
    'nginx: [emerg] unknown directive "proxy_pas" in /etc/nginx/sites-enabled/default:42',
    "Error: connect ECONNREFUSED 127.0.0.1:27017",
    "Failed password for invalid user admin from 203.0.113.9 port 52144 ssh2",
    "GET /api/health HTTP/1.1 200",
    "Filesystem      Size  Used Avail Use% Mounted on",
]


@pytest.mark.parametrize(("text", "secret"), SECRETS)
def test_secrets_are_masked(text: str, secret: str) -> None:
    out = redact_text(text)
    assert secret not in out
    assert MASK in out


@pytest.mark.parametrize("text", SAFE)
def test_ordinary_log_lines_are_left_alone(text: str) -> None:
    assert redact_text(text) == text


def test_context_survives_masking() -> None:
    assert redact_text("postgres://app:pw12345@db:5432/x") == f"postgres://app:{MASK}@db:5432/x"
    assert redact_text("DB_PASSWORD=Pa55w0rd! next") == f"DB_PASSWORD={MASK} next"


def test_redact_check_cleans_facts_raw_and_error() -> None:
    check = {
        "id": "service_logs",
        "ok": False,
        "durationMs": 3,
        "facts": {"lastError": "auth failed for postgres://u:topsecret@db/x", "lines": 4},
        "raw": "API_TOKEN=abcdef123456",
        "error": "bad --password=zzz9",
    }
    cleaned = redact_check(check)
    assert (
        "topsecret" not in str(cleaned)
        and "abcdef123456" not in str(cleaned)
        and "zzz9" not in str(cleaned)
    )
    assert cleaned["facts"]["lines"] == 4  # type: ignore[index]
    assert check["raw"] == "API_TOKEN=abcdef123456"  # the input is not modified
