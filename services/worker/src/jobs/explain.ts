import {
  COLLECTIONS,
  redactText,
  type EvidenceDoc,
  type IncidentDoc,
  type ServerDoc,
} from "@blackbox/shared/server";
import { ObjectId } from "mongodb";
import { describeEvidence, type ExplainInput } from "../ai/explainer.js";
import type { DiagnosisContext } from "../diagnosis/context.js";
import { slopePerMinute } from "../diagnosis/engine.js";
import { saveReport } from "../diagnosis/report.js";
import { thresholdContext } from "../diagnosis/run.js";
import type { JobContext } from "./context.js";

export interface ExplainJobData {
  incidentId: string;
}

export type ExplainOutcome = "saved" | "skipped_limit" | "skipped_disabled" | "missing" | "already_reported";

const dayKey = (now: Date): string => now.toISOString().slice(0, 10).replaceAll("-", "");

/** Summarises the metric window and error lines of a threshold incident for the prompt. */
export function describeThreshold(incident: IncidentDoc, context: DiagnosisContext): string {
  const lines = [
    `Rule that fired: ${incident.rule ?? "unknown"}${incident.trigger ? ` (value ${Math.round(incident.trigger.value)}${incident.trigger.source ? `, source ${incident.trigger.source}` : ""})` : ""}`,
    `Window: ${incident.window.from.toISOString()} to ${incident.window.to.toISOString()}`,
  ];
  for (const [name, points] of Object.entries(context.series)) {
    if (!points || points.length === 0) continue;
    const values = points.map((p) => p.value);
    lines.push(
      `${name}: first ${values[0]!.toFixed(1)}, last ${values.at(-1)!.toFixed(1)}, max ${Math.max(...values).toFixed(1)}, avg ${(values.reduce((a, b) => a + b, 0) / values.length).toFixed(1)}, trend ${slopePerMinute(points).toFixed(2)} per minute`,
    );
  }
  if (context.windowLogs.length > 0)
    lines.push("", "Error log lines in the window:", ...context.windowLogs.map((l) => l.text.slice(0, 400)));
  return redactText(lines.join("\n"));
}

/** Reserves one AI call for the user today; false when the daily limit is used up. */
async function reserveAiCall(ctx: JobContext, userId: string): Promise<boolean> {
  const key = ctx.keys.aiCalls(userId, dayKey(ctx.now()));
  const [count] =
    (await ctx.redis
      .multi()
      .incr(key)
      .expire(key, 2 * 24 * 3600, "NX")
      .exec()) ?? [];
  if (Number(count?.[1] ?? 0) > ctx.ai.dailyLimitPerUser) {
    await ctx.redis.decr(key);
    return false;
  }
  return true;
}

/**
 * The AI path for an incident no rule matched. The call is counted against the owner's daily
 * limit before it is made and given back if it fails, so retries can't burn the allowance.
 */
export async function processExplain(ctx: JobContext, data: ExplainJobData): Promise<ExplainOutcome> {
  const incident = await ctx.db
    .collection<IncidentDoc>(COLLECTIONS.incidents)
    .findOne({ _id: new ObjectId(data.incidentId) });
  if (!incident) return "missing";
  if (incident.reportId) return "already_reported";
  const server = await ctx.db.collection<ServerDoc>(COLLECTIONS.servers).findOne({ _id: incident.serverId });
  if (!server) return "missing";

  if (ctx.ai.dailyLimitPerUser === 0) {
    ctx.logger.info({ incidentId: data.incidentId }, "ai disabled (limit 0): no report written");
    return "skipped_disabled";
  }
  const userId = server.userId.toHexString();
  if (!(await reserveAiCall(ctx, userId))) {
    ctx.logger.warn({ incidentId: data.incidentId, userId }, "ai daily limit reached: no report written");
    ctx.metrics.aiCalls.inc({ outcome: "limit" });
    return "skipped_limit";
  }

  try {
    const input = await explainInput(ctx, incident, server.name);
    const result = await ctx.ai.explainer.explain(input);
    ctx.metrics.aiCalls.inc({ outcome: "ok" });
    await saveReport(ctx, incident, { content: result.content, source: "ai", confidence: result.confidence });
    return "saved";
  } catch (err) {
    await ctx.redis.decr(ctx.keys.aiCalls(userId, dayKey(ctx.now()))); // a failed call doesn't count
    ctx.metrics.aiCalls.inc({ outcome: "error" });
    throw err;
  }
}

async function explainInput(
  ctx: JobContext,
  incident: IncidentDoc,
  serverName: string,
): Promise<ExplainInput> {
  const base = {
    incidentId: incident._id.toHexString(),
    serverName,
    kind: incident.kind,
    title: incident.title,
  };
  if (incident.kind === "threshold") {
    return { ...base, facts: describeThreshold(incident, await thresholdContext(ctx, incident)) };
  }
  const evidence = incident.evidenceId
    ? await ctx.db.collection<EvidenceDoc>(COLLECTIONS.evidence).findOne({ _id: incident.evidenceId })
    : null;
  if (!evidence) throw new Error("evidence for the incident is missing");
  return {
    ...base,
    facts: describeEvidence({
      crash: { ...evidence.crash, at: evidence.crash.at.toISOString() },
      checks: evidence.checks,
    }),
  };
}
