import request from "supertest";
import { describe, expect, it } from "vitest";
import { createLogger, createMetrics } from "@blackbox/shared/server";
import { buildApp } from "./app.js";
import { configSchema } from "./config.js";

describe("crashlab app", () => {
  it("answers /healthz and /version", async () => {
    const config = configSchema.parse({ GIT_SHA: "abc123" });
    const app = buildApp({
      config,
      logger: createLogger("crashlab", "silent"),
      metrics: createMetrics("crashlab"),
    });
    expect((await request(app).get("/healthz")).status).toBe(200);
    expect((await request(app).get("/version")).body).toEqual({ gitSha: "abc123" });
  });
});
