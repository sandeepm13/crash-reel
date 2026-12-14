import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError, baseConfigSchema, metricsBatchSchema, parseConfig } from "./index.js";

describe("parseConfig", () => {
  it("applies defaults", () => {
    const r = parseConfig(baseConfigSchema, {});
    expect(r.ok && r.config.APP_NAME).toBe("Blackbox");
  });
  it("reports bad values without echoing them", () => {
    const r = parseConfig(z.object({ REDIS_URL: z.string().url() }), { REDIS_URL: "secret-nope" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain("REDIS_URL");
      expect(r.message).not.toContain("secret-nope");
    }
  });
});

describe("AppError", () => {
  it("serialises to the API error shape and omits empty details", () => {
    const body = new AppError("bad_input", "Nope", 400).toBody();
    expect(body).toEqual({ error: { code: "bad_input", message: "Nope" } });
  });
});

describe("metricsBatchSchema", () => {
  const sample = {
    ts: "2026-01-01T00:00:00.000Z", cpuPercent: 1, memUsedPercent: 2, diskUsedPercent: 3,
    netRxBytesPerSec: 0, netTxBytesPerSec: 0, topProcesses: [],
  };
  it("accepts a valid batch", () => {
    expect(metricsBatchSchema.safeParse({ samples: [sample] }).success).toBe(true);
  });
  it("rejects empty and non-UTC-ISO input", () => {
    expect(metricsBatchSchema.safeParse({ samples: [] }).success).toBe(false);
    expect(metricsBatchSchema.safeParse({ samples: [{ ...sample, ts: "yesterday" }] }).success).toBe(false);
  });
});
