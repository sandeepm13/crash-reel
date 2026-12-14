import { describe, expect, it } from "vitest";
import { configSchema } from "./config.js";

const base = { MONGODB_URI: "mongodb://localhost/blackbox", REDIS_URL: "redis://localhost:6379" };

describe("ingest config", () => {
  it("has safe defaults for limits and the Redis prefix", () => {
    const config = configSchema.parse(base);
    expect(config.INGEST_PORT).toBe(4100);
    expect(config.INGEST_RATE_LIMIT_PER_MINUTE).toBe(30);
    expect(config.REDIS_PREFIX).toBe("bb");
  });

  it("rejects a non-Redis REDIS_URL and a bad prefix", () => {
    expect(configSchema.safeParse({ ...base, REDIS_URL: "http://x" }).success).toBe(false);
    expect(configSchema.safeParse({ ...base, REDIS_PREFIX: "Bad Prefix!" }).success).toBe(false);
  });
});
