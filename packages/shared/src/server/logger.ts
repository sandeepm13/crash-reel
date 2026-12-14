import { pino, type Logger } from "pino";

export type { Logger };

// Belt and braces: we never log bodies or headers on purpose, but if someone does,
// these paths are masked instead of leaking keys, cookies or passwords.
const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  "*.password",
  "*.passwordHash",
  "*.apiKey",
  "*.token",
  "*.secret",
];

export function createLogger(service: string, level: string): Logger {
  return pino({
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  });
}
