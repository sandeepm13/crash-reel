import { describe, expect, it } from "vitest";
import { configSchema } from "./config.js";

const base = {
  MONGODB_URI: "mongodb://localhost:27017/x",
  REDIS_URL: "redis://localhost:6379",
  ALERTS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};

describe("worker config", () => {
  it("applies safe defaults: mock AI, 20 calls a day, 30 s timeout, 10 alerts an hour", () => {
    const config = configSchema.parse(base);
    expect(config).toMatchObject({
      AI_MODE: "mock",
      AI_MODEL: "claude-opus-5-5",
      AI_EFFORT: "medium",
      AI_DAILY_LIMIT_PER_USER: 20,
      AI_TIMEOUT_MS: 30_000,
      ALERTS_PER_HOUR_PER_USER: 10,
      SMTP_PORT: 587,
      SMTP_SECURE: false,
    });
    expect(config.ALERTS_ENCRYPTION_KEY).toHaveLength(32);
  });

  it("requires a 32-byte alerts key", () => {
    expect(configSchema.safeParse({ ...base, ALERTS_ENCRYPTION_KEY: undefined }).success).toBe(false);
    const short = configSchema.safeParse({
      ...base,
      ALERTS_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64"),
    });
    expect(short.success).toBe(false);
    expect(JSON.stringify(short.error?.issues)).toContain("openssl rand -base64 32");
  });

  it("rejects an unknown AI mode and needs SMTP user and password together", () => {
    expect(configSchema.safeParse({ ...base, AI_MODE: "maybe" }).success).toBe(false);
    expect(configSchema.safeParse({ ...base, SMTP_USER: "u" }).success).toBe(false);
    expect(configSchema.safeParse({ ...base, SMTP_USER: "u", SMTP_PASS: "p" }).success).toBe(true);
  });
});
