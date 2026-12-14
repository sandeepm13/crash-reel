import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signSession } from "../src/session.js";
import { PASSWORD, ORIGIN, startTestApi, type TestApi } from "./helpers.js";

let api: TestApi;
beforeAll(async () => void (api = await startTestApi({ LOGIN_MAX_ATTEMPTS: "5" })));
afterAll(async () => api.close());

const post = (url: string) => request(api.app).post(url).set("Origin", ORIGIN);
const cookiesOf = (res: request.Response): string[] =>
  (res.headers["set-cookie"] as unknown as string[]) ?? [];

describe("signup", () => {
  it("creates an account and signs in with a safe cookie", async () => {
    const res = await post("/api/auth/signup").send({ email: "Ann@Example.com", password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: "ann@example.com" });
    expect(res.body).not.toHaveProperty("passwordHash");
    const cookie = cookiesOf(res)[0] ?? "";
    expect(cookie).toContain("bb_session=");
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=604800/);
    // Plain http in development: Secure would stop the browser storing it, so it is https-only.
    expect(cookie).not.toMatch(/Secure/i);
  });

  it("marks the cookie Secure when the dashboard is served over https", async () => {
    const secure = await startTestApi({ PUBLIC_URL: "https://app.example.com" });
    try {
      const res = await request(secure.app)
        .post("/api/auth/signup")
        .set("Origin", "https://app.example.com")
        .send({ email: "s@example.com", password: PASSWORD });
      expect(cookiesOf(res)[0]).toMatch(/Secure/);
    } finally {
      await secure.close();
    }
  });

  it("never stores the password, only a bcrypt hash", async () => {
    await post("/api/auth/signup").send({ email: "hash@example.com", password: PASSWORD });
    const user = await api.stores.users.findOne({ email: "hash@example.com" });
    expect(user?.passwordHash).toMatch(/^\$2[aby]\$04\$/);
    expect(JSON.stringify(user)).not.toContain(PASSWORD);
  });

  it("rejects weak passwords with a field-level message", async () => {
    for (const password of ["short1", "onlyletterslong", "1234567890123"]) {
      const res = await post("/api/auth/signup").send({ email: "weak@example.com", password });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("validation_failed");
      expect(res.body.error.details[0].path).toBe("password");
    }
  });

  it("refuses a second account with the same email", async () => {
    await post("/api/auth/signup").send({ email: "dup@example.com", password: PASSWORD });
    const res = await post("/api/auth/signup").send({ email: "DUP@example.com", password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("conflict");
  });
});

describe("login, me and logout", () => {
  it("logs in, reads /me with the cookie, and logs out", async () => {
    await post("/api/auth/signup").send({ email: "flow@example.com", password: PASSWORD });
    const login = await post("/api/auth/login").send({ email: "flow@example.com", password: PASSWORD });
    expect(login.status).toBe(200);
    const cookie = cookiesOf(login)[0]?.split(";")[0] ?? "";
    const me = await request(api.app).get("/api/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.email).toBe("flow@example.com");
    const out = await post("/api/auth/logout").set("Cookie", cookie);
    expect(out.status).toBe(204);
    expect(cookiesOf(out)[0]).toMatch(/bb_session=;/);
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    await post("/api/auth/signup").send({ email: "same@example.com", password: PASSWORD });
    const wrong = await post("/api/auth/login").send({ email: "same@example.com", password: "nope-nope-1" });
    const unknown = await post("/api/auth/login").send({
      email: "ghost@example.com",
      password: "nope-nope-1",
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("rejects missing, garbage, expired-looking and wrongly signed cookies", async () => {
    expect((await request(api.app).get("/api/auth/me")).status).toBe(401);
    expect((await request(api.app).get("/api/auth/me").set("Cookie", "bb_session=garbage")).status).toBe(401);
    const forged = await signSession("a".repeat(24), { secret: "x".repeat(40), secure: false });
    expect((await request(api.app).get("/api/auth/me").set("Cookie", `bb_session=${forged}`)).status).toBe(
      401,
    );
  });

  it("stops a session when the account is deleted", async () => {
    const user = await api.signup();
    await api.stores.users.deleteOne({ email: user.email });
    expect((await api.as(user.cookie).get("/api/auth/me")).status).toBe(401);
  });
});

describe("login rate limit", () => {
  it("allows 5 tries per email and IP, then answers 429 with Retry-After", async () => {
    const email = "limit@example.com";
    for (let i = 0; i < 5; i++) {
      expect((await post("/api/auth/login").send({ email, password: "wrong-pass-1" })).status).toBe(401);
    }
    const blocked = await post("/api/auth/login").send({ email, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("rate_limited");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("does not block a different email from the same IP", async () => {
    const res = await post("/api/auth/login").send({
      email: "other-person@example.com",
      password: "wrong-pass-1",
    });
    expect(res.status).toBe(401);
  });
});

describe("request guards", () => {
  it("rejects a change from another origin (CSRF)", async () => {
    const res = await request(api.app)
      .post("/api/auth/login")
      .set("Origin", "https://evil.example")
      .send({ email: "a@example.com", password: "x" });
    expect(res.status).toBe(403);
  });

  it("accepts requests without Origin (curl) and rejects non-JSON bodies", async () => {
    const curl = await request(api.app)
      .post("/api/auth/login")
      .send({ email: "a@example.com", password: "x" });
    expect(curl.status).toBe(401);
    const form = await request(api.app)
      .post("/api/auth/login")
      .type("form")
      .send({ email: "a@example.com", password: "x" });
    expect(form.status).toBe(415);
    expect(form.body.error.code).toBe("unsupported_media_type");
  });

  it("answers errors in the standard shape without stack traces", async () => {
    const res = await request(api.app).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: "not_found", message: "Not found." } });
  });

  it("serves the OpenAPI docs only in development", async () => {
    expect((await request(api.app).get("/api/openapi.json")).body.openapi).toBe("3.1.0");
    expect((await request(api.app).get("/api/docs")).status).toBe(200);
    const prod = await startTestApi({ NODE_ENV: "production" });
    try {
      expect((await request(prod.app).get("/api/docs")).status).toBe(404);
      expect((await request(prod.app).get("/api/openapi.json")).status).toBe(404);
    } finally {
      await prod.close();
    }
  });
});

describe("change password", () => {
  it("needs the current password, then the new one signs in", async () => {
    const me = await api.signup();
    const email = me.email;
    const wrong = await api
      .as(me.cookie)
      .post("/api/auth/password")
      .send({ currentPassword: "not-it-at-all-1", newPassword: "brand-new-pass-7" });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details[0]).toMatchObject({ path: "currentPassword" });

    const weak = await api
      .as(me.cookie)
      .post("/api/auth/password")
      .send({ currentPassword: PASSWORD, newPassword: "short" });
    expect(weak.status).toBe(400);

    const ok = await api
      .as(me.cookie)
      .post("/api/auth/password")
      .send({ currentPassword: PASSWORD, newPassword: "brand-new-pass-7" });
    expect(ok.status).toBe(204);
    expect((await post("/api/auth/login").send({ email, password: PASSWORD })).status).toBe(401);
    expect((await post("/api/auth/login").send({ email, password: "brand-new-pass-7" })).status).toBe(200);
  });

  it("is for signed-in users only", async () => {
    const res = await post("/api/auth/password").send({
      currentPassword: "x",
      newPassword: "brand-new-pass-7",
    });
    expect(res.status).toBe(401);
  });
});
