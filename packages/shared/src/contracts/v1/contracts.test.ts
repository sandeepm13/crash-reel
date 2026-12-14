import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { BATCH_LIMITS, liveChannel, serverIdFromLiveChannel } from "../../constants.js";
import { readFixture } from "../../testing/fixtures.js";
import { AGENT_SCHEMAS, toJsonSchemaText } from "../json-schema.js";
import * as v1 from "./index.js";

const FIXTURES: Array<[string, z.ZodType]> = [
  ["enroll-request.json", v1.EnrollRequestSchema],
  ["enroll-response.json", v1.EnrollResponseSchema],
  ["discovery.json", v1.DiscoverySchema],
  ["batch.json", v1.BatchSchema],
  ["evidence-oom-kill.json", v1.EvidenceBundleSchema],
  ["incident-crash.json", v1.IncidentSchema],
  ["report-rule.json", v1.ReportSchema],
];

/** The first issue as "path: message", which is what a developer sees in a 400 response. */
function firstIssue(schema: z.ZodType, input: unknown): string {
  const result = schema.safeParse(input);
  if (result.success) return "valid";
  const issue = result.error.issues[0];
  return `${issue?.path.join(".")}: ${issue?.message}`;
}

const batch = () => structuredClone(readFixture("batch.json")) as v1.Batch;
const evidence = () => structuredClone(readFixture("evidence-oom-kill.json")) as v1.EvidenceBundle;

describe("fixtures", () => {
  it.each(FIXTURES)("%s is valid", (name, schema) => {
    expect(firstIssue(schema, readFixture(name))).toBe("valid");
  });

  it("every live event fixture is valid", () => {
    for (const event of readFixture("live-events.json") as unknown[]) {
      expect(firstIssue(v1.LiveEventSchema, event)).toBe("valid");
    }
  });

  it("the OOM evidence covers the whole checklist", () => {
    expect(
      evidence()
        .checks.map((c) => c.id)
        .sort(),
    ).toEqual([...v1.CHECK_IDS].sort());
  });
});

describe("Batch", () => {
  it("names a missing field", () => {
    const b: Partial<v1.Batch> = batch();
    delete b.sentAt;
    expect(firstIssue(v1.BatchSchema, b)).toBe("sentAt: is required");
  });

  it("names a wrong type", () => {
    const b = batch() as unknown as { metrics: Array<Record<string, unknown>> };
    b.metrics[0]!.cpu = "high";
    expect(firstIssue(v1.BatchSchema, b)).toBe(
      "metrics.0.cpu: Invalid input: expected number, received string",
    );
  });

  it("rejects too many metric points and log lines", () => {
    const b = batch();
    b.metrics = Array.from({ length: BATCH_LIMITS.metricPoints + 1 }, () => b.metrics[0]!);
    expect(firstIssue(v1.BatchSchema, b)).toBe("metrics: Too big: expected array to have <=120 items");
    const c = batch();
    c.logs = Array.from({ length: BATCH_LIMITS.logLines + 1 }, () => c.logs[0]!);
    expect(firstIssue(v1.BatchSchema, c)).toBe("logs: Too big: expected array to have <=5000 items");
  });

  it("rejects an oversized log line", () => {
    const b = batch();
    b.logs[0]!.line = "x".repeat(BATCH_LIMITS.logLineChars + 1);
    expect(firstIssue(v1.BatchSchema, b)).toBe(
      "logs.0.line: Too big: expected string to have <=4000 characters",
    );
  });

  it("rejects non-UTC times and unknown levels", () => {
    const b = batch();
    b.sentAt = "2026-03-01T15:00:05+01:00";
    expect(firstIssue(v1.BatchSchema, b)).toMatch(/^sentAt: must be an ISO-8601 UTC time/);
    const c = batch() as unknown as { logs: Array<{ level: string }> };
    c.logs[0]!.level = "verbose";
    expect(firstIssue(v1.BatchSchema, c)).toMatch(/^logs\.0\.level: Invalid option/);
  });
});

describe("EvidenceBundle", () => {
  it("rejects raw output over 4 KB, counted in bytes", () => {
    const e = evidence();
    e.checks[0]!.raw = "é".repeat(2049); // 2049 chars but 4098 bytes
    expect(firstIssue(v1.EvidenceBundleSchema, e)).toBe("checks.0.raw: must be at most 4096 bytes");
  });

  it("rejects unknown check ids, duplicates and unknown crash kinds", () => {
    const e = evidence() as unknown as { checks: Array<{ id: string }>; crash: { kind: string } };
    e.checks[0]!.id = "vibes";
    expect(firstIssue(v1.EvidenceBundleSchema, e)).toMatch(/^checks\.0\.id: Invalid option/);
    const d = evidence();
    d.checks = [d.checks[0]!, d.checks[0]!];
    expect(firstIssue(v1.EvidenceBundleSchema, d)).toBe("checks: each check id may appear only once");
    const k = evidence() as unknown as { crash: { kind: string } };
    k.crash.kind = "meltdown";
    expect(firstIssue(v1.EvidenceBundleSchema, k)).toMatch(/^crash\.kind: Invalid option/);
  });

  it("allows only strings, numbers and booleans as facts", () => {
    const e = evidence() as unknown as { checks: Array<{ facts: Record<string, unknown> }> };
    e.checks[0]!.facts.nested = { a: 1 };
    expect(firstIssue(v1.EvidenceBundleSchema, e)).toMatch(/^checks\.0\.facts\.nested: Invalid input/);
  });
});

describe("Report and Feedback", () => {
  it("requires a ruleId on rule reports", () => {
    const r = structuredClone(readFixture("report-rule.json")) as Partial<v1.Report>;
    delete r.ruleId;
    expect(firstIssue(v1.ReportSchema, r)).toBe("ruleId: rule reports need a ruleId");
  });

  it("validates feedback", () => {
    expect(firstIssue(v1.FeedbackSchema, { helpful: true })).toBe("valid");
    expect(firstIssue(v1.FeedbackSchema, { helpful: "yes" })).toBe(
      "helpful: Invalid input: expected boolean, received string",
    );
  });
});

describe("LiveEvent", () => {
  it("rejects an unknown event type", () => {
    expect(firstIssue(v1.LiveEventSchema, { type: "party", serverId: "65f0c0ffee0000000000a001" })).toMatch(
      /^type: Invalid discriminator value/,
    );
  });

  it("caps log events at 50 lines", () => {
    const [, logEvent] = readFixture("live-events.json") as Array<{ lines: unknown[] }>;
    logEvent!.lines = Array.from({ length: 51 }, () => logEvent!.lines[0]);
    expect(firstIssue(v1.LiveEventSchema, logEvent)).toBe(
      "lines: Too big: expected array to have <=50 items",
    );
  });
});

describe("live channel helpers", () => {
  it("round-trips a server id", () => {
    const id = "65f0c0ffee0000000000a001";
    expect(serverIdFromLiveChannel(liveChannel(id))).toBe(id);
    expect(serverIdFromLiveChannel("live:server:../../etc")).toBeNull();
  });
});

describe("agent JSON Schemas", () => {
  it.each(Object.entries(AGENT_SCHEMAS))("agent/schemas/%s.schema.json is up to date", (name, schema) => {
    const file = fileURLToPath(new URL(`../../../../../agent/schemas/${name}.schema.json`, import.meta.url));
    expect(readFileSync(file, "utf8").replace(/\r\n/g, "\n")).toBe(toJsonSchemaText(name, schema));
  });
});
