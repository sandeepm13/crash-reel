import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError } from "../errors.js";
import { createHttpApp, finalizeApp } from "./http.js";
import { createLogger } from "./logger.js";
import { createMetrics } from "./metrics.js";

function makeApp() {
  const app = createHttpApp({
    logger: createLogger("test", "silent"),
    metrics: createMetrics("test"),
    gitSha: "sha1",
  });
  app.post("/echo", express.json({ limit: "10b" }), (req, res) => {
    res.json(z.object({ n: z.number() }).parse(req.body));
  });
  app.get("/boom", () => {
    throw new Error("secret internals");
  });
  app.get("/teapot", () => {
    throw new AppError("conflict", "Already exists", 409);
  });
  return finalizeApp(app);
}

describe("createHttpApp", () => {
  const app = makeApp();

  it("serves the standard routes", async () => {
    expect((await request(app).get("/healthz")).body).toEqual({ status: "ok" });
    expect((await request(app).get("/readyz")).status).toBe(200);
    expect((await request(app).get("/version")).body).toEqual({ gitSha: "sha1" });
    expect((await request(app).get("/metrics")).text).toContain("http_requests_total");
  });

  it("echoes a safe request id and makes one up otherwise", async () => {
    expect(
      (await request(app).get("/healthz").set("x-request-id", "abcdef1234")).headers["x-request-id"],
    ).toBe("abcdef1234");
    expect(
      (await request(app).get("/healthz").set("x-request-id", "<script>")).headers["x-request-id"],
    ).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("maps errors to the standard shape without stack traces", async () => {
    const boom = await request(app).get("/boom");
    expect(boom.status).toBe(500);
    expect(boom.body).toEqual({ error: { code: "internal", message: "Something went wrong on our side." } });
    expect((await request(app).get("/teapot")).body.error.code).toBe("conflict");
    expect((await request(app).get("/nope")).status).toBe(404);
  });

  it("turns validation and size errors into 400 and 413", async () => {
    expect((await request(app).post("/echo").send({ n: "x" })).body.error.code).toBe("validation_failed");
    expect((await request(app).post("/echo").send({ n: 123456789012 })).status).toBe(413);
  });
});
