"""Masks secrets in evidence before it leaves the server.

Better to hide a harmless value than to send a password: when in doubt, mask. Every pattern
keeps enough context (the key name, the URL host) for the report to still make sense.
"""

from __future__ import annotations

import re

MASK = "[REDACTED]"

_SECRET_KEY_NAMES = (
    r"pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|"
    r"client[_-]?secret|auth(?:orization)?[_-]?(?:token|key)?|credentials?|session[_-]?(?:id|key)|"
    r"signing[_-]?key|encryption[_-]?key|webhook[_-]?url|dsn"
)

_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    # PEM private keys, whole block (or from the header to the end if the block was cut off).
    (
        re.compile(
            r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)"
        ),
        f"-----{MASK} PRIVATE KEY-----",
    ),
    # Authorization headers: "Authorization: Bearer x", "Bearer x", "Basic x".
    (re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}"), rf"\1 {MASK}"),
    # Credentials inside URLs: scheme://user:pass@host -> scheme://user:[REDACTED]@host
    (re.compile(r"([a-z][a-z0-9+.-]*://[^\s:/@]+:)[^\s@/]+@", re.IGNORECASE), rf"\1{MASK}@"),
    # Webhook URLs are secrets in themselves.
    (
        re.compile(r"https://(?:discord(?:app)?\.com/api/webhooks|hooks\.slack\.com/services)/\S+"),
        f"https://{MASK}",
    ),
    # Well-known token shapes.
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), MASK),  # AWS access key id
    (
        re.compile(
            r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b"
        ),
        MASK,
    ),
    (re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}\b"), MASK),  # Slack
    (re.compile(r"\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b"), MASK),  # Stripe
    (re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b"), MASK),  # Google API key
    (re.compile(r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b"), MASK),  # AI provider keys
    (re.compile(r"\bbb_[A-Za-z0-9_-]{20,}\b"), MASK),  # our own agent API keys
    (re.compile(r"\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b"), MASK),  # JWT
    # key=value, key: value, "key": "value", KEY=value in env dumps and configs.
    (
        re.compile(
            rf"""(?ix)
            (["']?[\w.-]*(?:{_SECRET_KEY_NAMES})[\w.-]*["']?\s*[:=]\s*)  # the key and separator
            (?!\[REDACTED\])
            ("[^"\n]*"|'[^'\n]*'|[^\s,;}}&]+)                        # the value
            """
        ),
        rf"\1{MASK}",
    ),
    # CLI flags: --password x, --token=x, -p x is too ambiguous and left alone.
    (re.compile(rf"(?i)(--(?:{_SECRET_KEY_NAMES})[=\s])(?!\[REDACTED\])\S+"), rf"\1{MASK}"),
]


def redact_text(text: str) -> str:
    for pattern, replacement in _PATTERNS:
        text = pattern.sub(replacement, text)
    return text


def redact_value(value: object) -> object:
    return redact_text(value) if isinstance(value, str) else value


def redact_check(check: dict[str, object]) -> dict[str, object]:
    facts = check.get("facts")
    cleaned = dict(check)
    if isinstance(facts, dict):
        cleaned["facts"] = {key: redact_value(value) for key, value in facts.items()}
    for field in ("raw", "error"):
        if isinstance(cleaned.get(field), str):
            cleaned[field] = redact_text(str(cleaned[field]))
    return cleaned
