import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import pino from "pino";
import { createMetrics } from "@blackbox/shared/server";
import { buildApp } from "./app.js";
import { configSchema } from "./config.js";

function setup() {
  const exit = vi.fn();
  const intervals: Array<{ fn: () => void; stopped: boolean }> = [];
  const lines: string[] = [];
  const logger = pino({ level: "debug" }, { write: (chunk: string) => void lines.push(chunk) });
  const app = buildApp({
    config: configSchema.parse({ GIT_SHA: "abc123", CRASHLAB_LEAK_LIMIT_MB: "40" }),
    logger,
    metrics: createMetrics("crashlab"),
    env: {
      exit,
      setInterval: (fn) => {
        const handle = { fn, stopped: false };
        intervals.push(handle);
        return () => void (handle.stopped = true);
      },
    },
  });
  return { app, exit, intervals, lines };
}

describe("crashlab app", () => {
  it("answers /healthz and /version", async () => {
    const { app } = setup();
    expect((await request(app).get("/healthz")).status).toBe(200);
    expect((await request(app).get("/version")).body).toEqual({ gitSha: "abc123" });
  });

  it("lists its scenarios", async () => {
    const { app } = setup();
    const res = await request(app).get("/");
    expect(res.body.scenarios).toContain("/missing-env");
  });

  it("/missing-env logs the missing setting and exits with 1", async () => {
    const { app, exit, lines } = setup();
    const res = await request(app).get("/missing-env");
    expect(res.status).toBe(202);
    expect(exit).toHaveBeenCalledWith(1);
    expect(lines.join("")).toContain("Missing required setting DATABASE_URL");
  });

  it("/crash logs a fatal error and exits with 1", async () => {
    const { app, exit, lines } = setup();
    await request(app).get("/crash");
    expect(exit).toHaveBeenCalledWith(1);
    expect(lines.join("")).toContain("Unhandled exception");
  });

  it("/db-down repeats the connection error, then gives up", async () => {
    const { app, exit, intervals, lines } = setup();
    await request(app).get("/db-down");
    for (let i = 0; i < 10; i++) intervals[0]!.fn();
    expect(lines.join("").match(/MongoServerSelectionError/g)).toHaveLength(10);
    expect(intervals[0]!.stopped).toBe(true);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("/log-storm writes 500 error lines per second and then stops", async () => {
    const { app, intervals, lines } = setup();
    await request(app).get("/log-storm");
    for (let i = 0; i < 10; i++) intervals[0]!.fn();
    expect(lines.join("").match(/upstream timed out/g)).toHaveLength(500);
    for (let i = 10; i < 300; i++) intervals[0]!.fn();
    expect(intervals[0]!.stopped).toBe(true);
  });

  it("/leak grows memory and stops at the safety limit", async () => {
    const { app, exit, intervals } = setup();
    await request(app).get("/leak");
    intervals[0]!.fn();
    expect(exit).not.toHaveBeenCalled();
    intervals[0]!.fn(); // 40 MB reaches the limit set in setup()
    expect(intervals[0]!.stopped).toBe(true);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("/cpu validates seconds", async () => {
    const { app } = setup();
    const bad = await request(app).get("/cpu?seconds=0");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("validation_failed");
    const ok = await request(app).get("/cpu?seconds=1");
    expect(ok.status).toBe(202);
  });
});
