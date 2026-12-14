/**
 * Second line of defence before text leaves for the AI: the agent already masks secrets on the
 * server, and this repeats the most common patterns in case an older agent or a new log
 * format slipped one through. Mirrors agent/src/blackbox_agent/redact.py (the full list).
 */
const MASK = "[REDACTED]";
const SECRET_KEYS =
  "pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|" +
  "client[_-]?secret|credentials?|signing[_-]?key|encryption[_-]?key|webhook[_-]?url|dsn";

const PATTERNS: Array<[RegExp, string]> = [
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    `-----${MASK} PRIVATE KEY-----`,
  ],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${MASK}`],
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, `$1${MASK}@`],
  [/https:\/\/(?:discord(?:app)?\.com\/api\/webhooks|hooks\.slack\.com\/services)\/\S+/g, `https://${MASK}`],
  [/\bAKIA[0-9A-Z]{16}\b/g, MASK],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/g, MASK],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, MASK],
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g, MASK],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g, MASK],
  [/\bbb_[A-Za-z0-9_-]{20,}\b/g, MASK],
  [/\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, MASK],
  [
    new RegExp(
      `(["']?[\\w.-]*(?:${SECRET_KEYS})[\\w.-]*["']?\\s*[:=]\\s*)(?!\\[REDACTED\\])("[^"\\n]*"|'[^'\\n]*'|[^\\s,;}&]+)`,
      "gi",
    ),
    `$1${MASK}`,
  ],
];

export function redactText(text: string): string {
  return PATTERNS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}
