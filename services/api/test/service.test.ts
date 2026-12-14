import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORIGIN, PASSWORD, startTestApi, type TestApi } from "./helpers.js";

let api: TestApi;
beforeAll(async () => void (api = await startTestApi({ SIGNUP_MAX_PER_HOUR: "2" })));
afterAll(async () => api.close());

describe("service routes", () => {
  it("answers /healthz, /version and /metrics", async () => {
    expect((await request(api.app).get("/healthz")).status).toBe(200);
    expect((await request(api.app).get("/version")).body).toEqual({ gitSha: "dev" });
    expect((await request(api.app).get("/metrics")).text).toContain("http_request");
  });

  it("limits signups per IP", async () => {
    const signup = (n: number) =>
      request(api.app)
        .post("/api/auth/signup")
        .set("Origin", ORIGIN)
        .send({ email: `rl${n}@example.com`, password: PASSWORD });
    expect((await signup(1)).status).toBe(201);
    expect((await signup(2)).status).toBe(201);
    const blocked = await signup(3);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeTruthy();
  });

  it("sets no-store on API answers and security headers on everything", async () => {
    const res = await request(api.app).get("/api/auth/me");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
});
