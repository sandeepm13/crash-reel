import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError, baseConfigSchema, parseConfig } from "./index.js";

describe("parseConfig", () => {
  it("applies defaults", () => {
    const r = parseConfig(baseConfigSchema, {});
    expect(r.ok && r.config.APP_NAME).toBe("Blackbox");
  });

  it("names a missing variable clearly", () => {
    const r = parseConfig(z.object({ REDIS_URL: z.url() }), {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("REDIS_URL: is required but not set");
  });

  it("reports bad values without echoing them", () => {
    const r = parseConfig(z.object({ REDIS_URL: z.url() }), { REDIS_URL: "secret-nope" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain("REDIS_URL");
      expect(r.message).not.toContain("secret-nope");
    }
  });
});

describe("AppError", () => {
  it("serialises to the API error shape and omits empty details", () => {
    const body = new AppError("bad_request", "Nope", 400).toBody();
    expect(body).toEqual({ error: { code: "bad_request", message: "Nope" } });
  });
});
