import { JOB_NAMES } from "@blackbox/shared";
import {
  COLLECTIONS,
  type EvidenceDoc,
  type IncidentDoc,
  type LogDoc,
  type MetricDoc,
} from "@blackbox/shared/server";
import type { JobContext } from "../jobs/context.js";
import { crashContext, type DiagnosisContext } from "./context.js";
import { bestMatch, renderReport } from "./engine.js";
import { saveReport } from "./report.js";
import type { MetricName } from "./rule-schema.js";

const METRIC_FIELDS: MetricName[] = ["memUsedPct", "cpu", "diskUsedPct", "swapUsedPct", "load1"];
const WINDOW_LOG_LIMIT = 30;

/** Everything a threshold rule may look at: the 10 minutes of metrics and the error lines before the breach. */
export async function thresholdContext(ctx: JobContext, incident: IncidentDoc): Promise<DiagnosisContext> {
  const metrics = await ctx.db
    .collection<MetricDoc>(COLLECTIONS.metrics)
    .find({ "meta.serverId": incident.serverId, t: { $gte: incident.window.from, $lte: incident.window.to } })
    .sort({ t: 1 })
    .toArray();
  const series: DiagnosisContext["series"] = {};
  for (const field of METRIC_FIELDS) {
    series[field] = metrics.map((m) => ({ t: m.t.getTime(), value: m[field] }));
  }
  const logs = await ctx.db
    .collection<LogDoc>(COLLECTIONS.logs)
    .find({
      serverId: incident.serverId,
      t: { $gte: incident.window.from, $lte: incident.window.to },
      sev: { $gte: 3 },
    })
    .sort({ t: -1 })
    .limit(WINDOW_LOG_LIMIT)
    .toArray();
  return {
    kind: "threshold",
    checks: new Map(),
    windowLogs: logs
      .reverse()
      .map((l) => ({ source: "logs", text: `${l.source}: ${l.line}`, t: l.t.toISOString() })),
    ...(incident.rule ? { incidentRule: incident.rule } : {}),
    ...(incident.trigger ? { trigger: incident.trigger } : {}),
    series,
  };
}

export function evidenceContext(evidence: EvidenceDoc): DiagnosisContext {
  return crashContext({
    crash: { ...evidence.crash, at: evidence.crash.at.toISOString() },
    checks: evidence.checks,
  });
}

/**
 * Tries the rules. A match becomes the report right away; no match queues an "explain" job
 * for the AI. Returns which path was taken.
 */
export async function diagnose(
  ctx: JobContext,
  incident: IncidentDoc,
  diagnosisContext: DiagnosisContext,
): Promise<"rule" | "explain"> {
  const match = bestMatch(ctx.rules, diagnosisContext);
  if (match) {
    await saveReport(ctx, incident, {
      content: renderReport(match, diagnosisContext),
      source: "rule",
      ruleId: match.rule.id,
      confidence: match.rule.confidence,
    });
    return "rule";
  }
  const incidentId = incident._id.toHexString();
  await ctx.queues.explain.add(JOB_NAMES.explain, { incidentId }, { jobId: `explain-${incidentId}` });
  return "explain";
}
