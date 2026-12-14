import type { v1 } from "@blackbox/shared";
import { JOB_NAMES } from "@blackbox/shared";
import {
  COLLECTIONS,
  encryptSecret,
  type AlertChannelDoc,
  type EvidenceJobData,
  type IncidentDoc,
  type MetricDoc,
  type ReportDoc,
  type ServerDoc,
} from "@blackbox/shared/server";
import { readFixture } from "@blackbox/shared/testing";
import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { JobContext } from "../src/jobs/context.js";
import { processAlerts, processTestAlert } from "../src/jobs/alerts.js";
import { processEvidence, processThresholdReport } from "../src/jobs/evidence.js";
import { processExplain } from "../src/jobs/explain.js";
import { ALERT_KEY, createWorld, insertServer, type TestWorld } from "./helpers.js";

let world: TestWorld;
const ctx = (): JobContext => world.ctx;
const incidents = () => world.ctx.db.collection<IncidentDoc>(COLLECTIONS.incidents);
const reports = () => world.ctx.db.collection<ReportDoc>(COLLECTIONS.reports);

beforeAll(async () => {
  world = await createWorld();
});
beforeEach(() => world.resetHooks());
afterAll(async () => {
  await world.close();
});

function evidenceFor(serverId: string, over: Partial<EvidenceJobData> = {}): EvidenceJobData {
  return {
    ...(readFixture("evidence-oom-kill.json") as v1.EvidenceBundle),
    serverId,
    receivedAt: "2026-03-01T14:10:08.000Z",
    ...over,
  };
}

/** Evidence that no shipped rule recognises. */
function unknownCrash(serverId: string): EvidenceJobData {
  const base = evidenceFor(serverId);
  return {
    ...base,
    crash: { kind: "service_failed", target: "mystery.service", at: "2026-03-01T15:00:00.000Z" },
    collectedAt: "2026-03-01T15:00:05.000Z",
    checks: [{ id: "what_died", ok: true, durationMs: 5, facts: { target: "mystery.service" }, raw: "" }],
  };
}

describe("crash evidence", () => {
  it("opens an incident, saves the evidence, publishes it and writes a rule-based report", async () => {
    const serverId = await insertServer(world, "online");
    const outcome = await processEvidence(ctx(), `evidence-${serverId}-1`, evidenceFor(serverId));
    expect(outcome).toBe("rule");

    const incident = (await incidents().findOne({ serverId: new ObjectId(serverId) }))!;
    expect(incident).toMatchObject({
      kind: "crash",
      severity: "critical",
      status: "open",
      title: "crashlab.service was killed (out of memory)",
    });
    expect(incident.window.to.toISOString()).toBe("2026-03-01T14:10:00.000Z");
    expect(incident.window.from.toISOString()).toBe("2026-03-01T14:00:00.000Z");

    const evidence = await ctx().db.collection(COLLECTIONS.evidence).findOne({ _id: incident.evidenceId });
    expect(evidence?.checks).toHaveLength(14);

    const report = (await reports().findOne({ incidentId: incident._id }))!;
    expect(report).toMatchObject({ source: "rule", ruleId: "oom_memory_leak", confidence: "high" });
    expect(report.evidenceLines.map((l) => l.text).join("\n")).toContain("Killed process 4121 (node)");
    expect(incident.reportId?.equals(report._id)).toBe(true);

    const types = world.events.filter((e) => "incident" in e || "report" in e).map((e) => e.type);
    expect(types).toEqual(["incident:new", "report:ready"]);
    expect(await world.queues.alerts.getJob(`alerts-${incident._id.toHexString()}`)).toBeTruthy();
  });

  it("is idempotent: the same job twice gives one incident and one report", async () => {
    const serverId = await insertServer(world, "online");
    const data = evidenceFor(serverId);
    await processEvidence(ctx(), `evidence-${serverId}-9`, data);
    await processEvidence(ctx(), `evidence-${serverId}-9`, data);
    const sid = new ObjectId(serverId);
    expect(await incidents().countDocuments({ serverId: sid })).toBe(1);
    const incident = (await incidents().findOne({ serverId: sid }))!;
    expect(await reports().countDocuments({ incidentId: incident._id })).toBe(1);
    expect(world.events.filter((e) => e.type === "incident:new" && e.serverId === serverId)).toHaveLength(1);
    expect(world.events.filter((e) => e.type === "report:ready" && e.serverId === serverId)).toHaveLength(1);
  });

  it("queues an explain job when no rule matches, then the AI report is saved with source ai", async () => {
    const serverId = await insertServer(world, "online");
    expect(await processEvidence(ctx(), `evidence-${serverId}-2`, unknownCrash(serverId))).toBe("explain");
    const incident = (await incidents().findOne({ serverId: new ObjectId(serverId) }))!;
    expect(incident.reportId).toBeUndefined();
    const job = await world.queues.explain.getJob(`explain-${incident._id.toHexString()}`);
    expect(job?.data).toEqual({ incidentId: incident._id.toHexString() });

    expect(await processExplain(ctx(), job!.data)).toBe("saved");
    const report = (await reports().findOne({ incidentId: incident._id }))!;
    expect(report).toMatchObject({ source: "ai", confidence: "low" });
    expect(world.explained.at(-1)).toMatchObject({
      serverName: "web-01",
      title: "mystery.service failed",
      kind: "crash",
    });
    expect(world.events.some((e) => e.type === "report:ready" && e.serverId === serverId)).toBe(true);
    expect(await processExplain(ctx(), job!.data)).toBe("already_reported");
  });
});

describe("AI guards", () => {
  async function unexplained(): Promise<{ incidentId: string; userId: string }> {
    const serverId = await insertServer(world, "online");
    const server = (await ctx()
      .db.collection<ServerDoc>(COLLECTIONS.servers)
      .findOne({ _id: new ObjectId(serverId) }))!;
    await processEvidence(ctx(), `evidence-${serverId}-3`, unknownCrash(serverId));
    const incident = (await incidents().findOne({ serverId: server._id }))!;
    return { incidentId: incident._id.toHexString(), userId: server.userId.toHexString() };
  }

  it("stops at the daily limit and does not call the AI", async () => {
    const { incidentId } = await unexplained();
    const limited: JobContext = { ...ctx(), ai: { ...ctx().ai, dailyLimitPerUser: 1 } };
    const before = world.explained.length;
    expect(await processExplain(limited, { incidentId })).toBe("saved");
    const second = await unexplained();
    // Different user, so make the same user hit the cap by pre-filling their counter.
    const day = ctx().now().toISOString().slice(0, 10).replaceAll("-", "");
    await ctx().redis.set(ctx().keys.aiCalls(second.userId, day), "1");
    expect(await processExplain(limited, { incidentId: second.incidentId })).toBe("skipped_limit");
    expect(world.explained.length).toBe(before + 1);
    expect(await ctx().redis.get(ctx().keys.aiCalls(second.userId, day))).toBe("1"); // the refused call is not counted
  });

  it("gives the call back when the AI fails, so retries don't use up the allowance", async () => {
    const { incidentId, userId } = await unexplained();
    world.hooks.explain = async () => {
      throw new Error("model overloaded");
    };
    await expect(processExplain(ctx(), { incidentId })).rejects.toThrow("overloaded");
    const day = ctx().now().toISOString().slice(0, 10).replaceAll("-", "");
    expect(await ctx().redis.get(ctx().keys.aiCalls(userId, day))).toBe("0");
    expect(await reports().findOne({ incidentId: new ObjectId(incidentId) })).toBeNull();
  });

  it("does nothing when the AI is switched off (limit 0)", async () => {
    const { incidentId } = await unexplained();
    const off: JobContext = { ...ctx(), ai: { ...ctx().ai, dailyLimitPerUser: 0 } };
    expect(await processExplain(off, { incidentId })).toBe("skipped_disabled");
  });
});

describe("threshold incidents", () => {
  it("diagnose from the metrics around the breach (memory_climbing_steadily)", async () => {
    const serverId = await insertServer(world, "online");
    const sid = new ObjectId(serverId);
    const at = new Date("2026-03-01T14:10:00.000Z");
    const base = (readFixture("batch.json") as v1.Batch).metrics[0]!;
    const points: MetricDoc[] = Array.from({ length: 60 }, (_, i) => ({
      t: new Date(at.getTime() - (60 - i) * 10_000),
      meta: { serverId: sid },
      cpu: base.cpu,
      memUsedPct: 55 + i * 0.65,
      swapUsedPct: 0,
      diskUsedPct: base.diskUsedPct,
      load1: base.load1,
      netInKb: 0,
      netOutKb: 0,
    }));
    await ctx().db.collection<MetricDoc>(COLLECTIONS.metrics).insertMany(points);
    const incident: IncidentDoc = {
      _id: new ObjectId(),
      serverId: sid,
      kind: "threshold",
      title: "Memory above 90%",
      severity: "warning",
      status: "open",
      startedAt: at,
      window: { from: new Date(at.getTime() - 600_000), to: at },
      rule: "memory_high",
      lastBreachAt: at,
      trigger: { value: 93.2 },
    };
    await incidents().insertOne(incident);

    expect(await processThresholdReport(ctx(), { incidentId: incident._id.toHexString() })).toBe("rule");
    const report = (await reports().findOne({ incidentId: incident._id }))!;
    expect(report).toMatchObject({ source: "rule", ruleId: "memory_climbing_steadily" });
    expect(report.whatHappened).toContain("93%");
    expect(report.evidenceLines[0]).toMatchObject({ source: "metrics" });
  });

  it("falls back to the AI when no metric rule fits", async () => {
    const serverId = await insertServer(world, "online");
    const at = new Date("2026-03-01T14:10:00.000Z");
    const incident: IncidentDoc = {
      _id: new ObjectId(),
      serverId: new ObjectId(serverId),
      kind: "threshold",
      title: "Something odd",
      severity: "warning",
      status: "open",
      startedAt: at,
      window: { from: new Date(at.getTime() - 600_000), to: at },
      rule: "unknown_rule",
      lastBreachAt: at,
    };
    await incidents().insertOne(incident);
    expect(await processThresholdReport(ctx(), { incidentId: incident._id.toHexString() })).toBe("explain");
    expect(await processExplain(ctx(), { incidentId: incident._id.toHexString() })).toBe("saved");
    expect(world.explained.at(-1)?.facts).toContain("Rule that fired: unknown_rule");
  });
});

describe("alerts", () => {
  interface Owner {
    userId: ObjectId;
    serverId: ObjectId;
  }

  /** A fresh owner (so hourly counters and channels never mix between tests). */
  async function newOwner(): Promise<Owner> {
    const serverId = new ObjectId();
    const userId = new ObjectId();
    await ctx()
      .db.collection<ServerDoc>(COLLECTIONS.servers)
      .insertOne({ _id: serverId, userId, name: "web-01", status: "online", createdAt: new Date() });
    return { userId, serverId };
  }

  async function addChannel(
    owner: Owner,
    type: AlertChannelDoc["type"],
    target: string,
    enabled = true,
  ): Promise<string> {
    const _id = new ObjectId();
    await ctx()
      .db.collection<AlertChannelDoc>(COLLECTIONS.alertChannels)
      .insertOne({
        _id,
        userId: owner.userId,
        type,
        name: `${type}-channel`,
        enabled,
        target: encryptSecret(target, ALERT_KEY),
        last4: target.slice(-4),
        createdAt: new Date(),
      });
    return _id.toHexString();
  }

  /** An incident with a report, ready to alert on. */
  async function incidentWithReport(owner: Owner): Promise<string> {
    const _id = new ObjectId();
    const at = new Date();
    await incidents().insertOne({
      _id,
      serverId: owner.serverId,
      kind: "crash",
      title: "api.service failed",
      severity: "critical",
      status: "open",
      startedAt: at,
      window: { from: at, to: at },
    });
    await reports().insertOne({
      _id: new ObjectId(),
      incidentId: _id,
      whatHappened: "The API stopped.",
      why: ["The log shows an error."],
      evidenceLines: [],
      fixNow: [{ text: "Restart it." }],
      prevent: "Monitor it.",
      source: "rule",
      ruleId: "r",
      confidence: "high",
      createdAt: at,
    });
    return _id.toHexString();
  }

  it("sends to each enabled channel with the decrypted target, and only once per incident", async () => {
    const owner = await newOwner();
    await addChannel(owner, "discord", "https://discord.com/api/webhooks/1/secret-token");
    await addChannel(owner, "slack", "https://hooks.slack.com/services/T/B/secret");
    await addChannel(owner, "slack", "https://hooks.slack.com/services/T/B/disabled", false);
    const incidentId = await incidentWithReport(owner);
    const before = world.delivered.length;

    expect(await processAlerts(ctx(), { incidentId })).toEqual({ sent: 2, skipped: 0 });
    const delivered = world.delivered.slice(before);
    expect(delivered.map((d) => d.target.type).sort()).toEqual(["discord", "slack"]);
    const discord = delivered.find((d) => d.target.type === "discord")!;
    expect(discord.target.address).toBe("https://discord.com/api/webhooks/1/secret-token");
    expect(discord.message.link).toBe(`https://blackbox.test/app/incidents/${incidentId}`);
    expect(discord.message.text).toContain("web-01");
    expect(discord.severity).toBe("critical");

    // A second run (a BullMQ retry or a duplicate job) sends nothing new.
    expect(await processAlerts(ctx(), { incidentId })).toEqual({ sent: 0, skipped: 2 });
    expect(world.delivered).toHaveLength(before + 2);
  });

  it("sends nothing for an incident without a report, or an owner without channels", async () => {
    const owner = await newOwner();
    const withoutChannels = await incidentWithReport(owner);
    expect(await processAlerts(ctx(), { incidentId: withoutChannels })).toEqual({ sent: 0, skipped: 0 });
    expect(await processAlerts(ctx(), { incidentId: new ObjectId().toHexString() })).toEqual({
      sent: 0,
      skipped: 0,
    });
  });

  it("retries only the channel that failed", async () => {
    const owner = await newOwner();
    await addChannel(owner, "slack", "https://hooks.slack.com/services/T/B/good");
    await addChannel(owner, "discord", "https://discord.com/api/webhooks/2/bad");
    const incidentId = await incidentWithReport(owner);

    const attempts: string[] = [];
    world.hooks.deliver = async ({ target }) => {
      attempts.push(target.address);
      if (target.address.endsWith("/bad")) throw new Error("HTTP 500");
    };
    await expect(processAlerts(ctx(), { incidentId })).rejects.toThrow(
      /1 alert channel\(s\) failed: discord-channel/,
    );
    expect(attempts).toHaveLength(2);

    attempts.length = 0;
    world.hooks.deliver = async ({ target }) => void attempts.push(target.address);
    expect(await processAlerts(ctx(), { incidentId })).toEqual({ sent: 1, skipped: 1 });
    expect(attempts).toEqual(["https://discord.com/api/webhooks/2/bad"]);
  });

  it("allows at most 10 alerts per hour per user", async () => {
    const owner = await newOwner();
    await addChannel(owner, "slack", "https://hooks.slack.com/services/T/B/ops");
    const before = world.delivered.length;
    let sent = 0;
    for (let i = 0; i < 12; i++)
      sent += (await processAlerts(ctx(), { incidentId: await incidentWithReport(owner) })).sent;
    expect(sent).toBe(10);
    expect(world.delivered.length - before).toBe(10);
  });

  it("sends a test message to one channel without retrying when it fails", async () => {
    const owner = await newOwner();
    const channelId = await addChannel(owner, "discord", "https://discord.com/api/webhooks/4/test-token");
    const before = world.delivered.length;
    expect(await processTestAlert(ctx(), { channelId })).toEqual({ sent: true });
    const sent = world.delivered.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.target.address).toBe("https://discord.com/api/webhooks/4/test-token");
    expect(sent[0]?.message.text).toContain("test message");

    world.hooks.deliver = async () => {
      throw new Error("failed POST https://discord.com/api/webhooks/4/test-token");
    };
    // Reported as not sent instead of thrown, so BullMQ doesn't retry and spam the channel.
    expect(await processTestAlert(ctx(), { channelId })).toEqual({ sent: false });
    expect(await processTestAlert(ctx(), { channelId: new ObjectId().toHexString() })).toEqual({
      sent: false,
    });
  });

  it("keeps the webhook URL out of the failure message", async () => {
    const owner = await newOwner();
    await addChannel(owner, "discord", "https://discord.com/api/webhooks/3/leaky");
    world.hooks.deliver = async () => {
      throw new Error("failed POST https://discord.com/api/webhooks/3/leaky");
    };
    const error = await processAlerts(ctx(), { incidentId: await incidentWithReport(owner) }).then(
      () => new Error("expected a failure"),
      (e: unknown) => e as Error,
    );
    expect(error.message).not.toContain("leaky");
  });
});

it("the evidence job name matches what ingest enqueues", () => {
  expect(JOB_NAMES.evidence).toBe("evidence");
});
