import type { v1 } from "@blackbox/shared";
import { REPLAY_WINDOW_MINUTES } from "@blackbox/shared";
import {
  COLLECTIONS,
  incidentToContract,
  type EvidenceDoc,
  type EvidenceJobData,
  type IncidentDoc,
} from "@blackbox/shared/server";
import { MongoServerError, ObjectId } from "mongodb";
import { diagnose, evidenceContext, thresholdContext } from "../diagnosis/run.js";
import { deterministicId } from "../ids.js";
import type { JobContext } from "./context.js";

const CRASH_TITLES: Record<v1.CrashKind, (target: string) => string> = {
  service_failed: (t) => `${t} failed`,
  container_exit: (t) => `Container ${t} exited`,
  oom_kill: (t) => `${t} was killed (out of memory)`,
  manual: (t) => `Manual investigation of ${t}`,
};

export function crashIncidentTitle(crash: v1.Crash): string {
  return CRASH_TITLES[crash.kind](crash.target).slice(0, 200);
}

async function insertIgnoringDuplicate<T extends { _id: ObjectId }>(
  collection: ReturnType<JobContext["db"]["collection"]>,
  doc: T,
): Promise<boolean> {
  try {
    await collection.insertOne(doc);
    return true;
  } catch (err) {
    if (err instanceof MongoServerError && err.code === 11000) return false;
    throw err;
  }
}

/**
 * Evidence from the agent: open a crash incident, keep the evidence, tell the dashboard, then
 * diagnose. Ids come from the job id, so a retry after a partial failure picks up where the
 * first attempt stopped instead of creating a second incident.
 */
export async function processEvidence(
  ctx: JobContext,
  jobId: string,
  data: EvidenceJobData,
): Promise<"rule" | "explain"> {
  const { crash, serverId } = data;
  const at = new Date(crash.at);
  const incidentId = deterministicId(`incident:${jobId}`);
  const evidenceId = deterministicId(`evidence:${jobId}`);

  const incident: IncidentDoc = {
    _id: incidentId,
    serverId: new ObjectId(serverId),
    kind: "crash",
    title: crashIncidentTitle(crash),
    severity: crash.kind === "manual" ? "warning" : "critical",
    status: "open",
    startedAt: at,
    window: { from: new Date(at.getTime() - REPLAY_WINDOW_MINUTES * 60_000), to: at },
    evidenceId,
  };
  const evidence: EvidenceDoc = {
    _id: evidenceId,
    incidentId,
    serverId: incident.serverId,
    crash: { ...crash, at },
    checks: data.checks,
    collectedAt: new Date(data.collectedAt),
    receivedAt: new Date(data.receivedAt),
  };

  await insertIgnoringDuplicate(ctx.db.collection(COLLECTIONS.evidence), evidence);
  const created = await insertIgnoringDuplicate(ctx.db.collection(COLLECTIONS.incidents), incident);
  if (created) {
    ctx.metrics.incidentsOpened.inc({ kind: "crash", rule: crash.kind });
    await ctx.live.publish({ type: "incident:new", serverId, incident: incidentToContract(incident) });
  }
  const stored =
    (await ctx.db.collection<IncidentDoc>(COLLECTIONS.incidents).findOne({ _id: incidentId })) ?? incident;
  return diagnose(ctx, stored, evidenceContext(evidence));
}

export interface ThresholdReportJobData {
  incidentId: string;
}

/** Threshold incidents have no evidence bundle: judge them from the metrics and logs around the breach. */
export async function processThresholdReport(
  ctx: JobContext,
  data: ThresholdReportJobData,
): Promise<"rule" | "explain" | "missing"> {
  const incident = await ctx.db
    .collection<IncidentDoc>(COLLECTIONS.incidents)
    .findOne({ _id: new ObjectId(data.incidentId) });
  if (!incident) return "missing";
  return diagnose(ctx, incident, await thresholdContext(ctx, incident));
}
