import { describe, expect, it } from "vitest";
import { configSchema } from "./config.js";

const valid = {
  MONGODB_URI: "mongodb://localhost/test",
  REDIS_URL: "redis://localhost",
  JWT_SECRET: "x".repeat(32),
  PUBLIC_URL: "http://localhost:3000",
  ALERTS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};

describe("api config", () => {
  it("accepts a complete configuration and applies defaults", () => {
    const config = configSchema.parse(valid);
    expect(config.API_PORT).toBe(4000);
    expect(config.BCRYPT_COST).toBe(12);
    expect(config.LOGIN_MAX_ATTEMPTS).toBe(5);
    expect(config.ALERTS_ENCRYPTION_KEY).toHaveLength(32);
  });

  it.each([
    ["a short JWT secret", { JWT_SECRET: "short" }],
    ["a non-Redis REDIS_URL", { REDIS_URL: "http://x" }],
    ["a PUBLIC_URL that is not http(s)", { PUBLIC_URL: "ftp://x" }],
    ["an encryption key of the wrong length", { ALERTS_ENCRYPTION_KEY: "c2hvcnQ=" }],
    ["a bcrypt cost below 4", { BCRYPT_COST: "3" }],
  ])("rejects %s", (_name, override) => {
    expect(configSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });
});
