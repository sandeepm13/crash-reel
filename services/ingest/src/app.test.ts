import request from "supertest";
import { describe, expect, it } from "vitest";
import { createLogger, createMetrics } from "@blackbox/shared/server";
import { buildApp } from "./app.js";
import { configSchema } from "./config.js";

const config = configSchema.parse({
  MONGODB_URI: "mongodb://localhost/test",
  REDIS_URL: "redis://localhost",
});
const deps = { config, logger: createLogger("ingest", "silent"), metrics: createMetrics("ingest") };

describe("ingest app", () => {
  it("answers /healthz", async () => {
    const res = await request(buildApp({ ...deps, readiness: {} })).get("/healthz");
    expect(res.status).toBe(200);
  });

  it("reports not ready when a dependency fails", async () => {
    const down = async () => {
      throw new Error("down");
    };
    const res = await request(buildApp({ ...deps, readiness: { mongo: down } })).get("/readyz");
    expect(res.status).toBe(503);
    expect(res.body.checks).toEqual({ mongo: "unavailable" });
  });

  it("rejects a non-Redis REDIS_URL", () => {
    expect(configSchema.safeParse({ MONGODB_URI: "mongodb://x/y", REDIS_URL: "http://x" }).success).toBe(
      false,
    );
  });
});
