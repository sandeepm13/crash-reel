import type { v1 } from "@blackbox/shared";
import { JOB_NAMES } from "@blackbox/shared";
import { COLLECTIONS, reportToContract, type IncidentDoc, type ReportDoc } from "@blackbox/shared/server";
import { MongoServerError } from "mongodb";
import { deterministicId } from "../ids.js";
import type { JobContext } from "../jobs/context.js";

export interface NewReport {
  content: v1.ReportContent;
  source: "rule" | "ai";
  ruleId?: string;
  confidence: v1.Confidence;
}

/**
 * Saves the incident's report (one per incident, enforced by a unique index and a derived _id),
 * links it to the incident, tells the dashboard, and queues the alert. Safe to run twice: the
 * second run finds the first one's report and only repeats the harmless steps.
 */
export async function saveReport(
  ctx: JobContext,
  incident: IncidentDoc,
  report: NewReport,
): Promise<ReportDoc> {
  const doc: ReportDoc = {
    _id: deterministicId(`report:${incident._id.toHexString()}`),
    incidentId: incident._id,
    ...report.content,
    source: report.source,
    ...(report.ruleId ? { ruleId: report.ruleId } : {}),
    confidence: report.confidence,
    createdAt: ctx.now(),
  };
  const reports = ctx.db.collection<ReportDoc>(COLLECTIONS.reports);
  try {
    await reports.insertOne(doc);
  } catch (err) {
    if (!(err instanceof MongoServerError && err.code === 11000)) throw err;
    const existing = await reports.findOne({ incidentId: incident._id });
    if (existing) return existing; // an earlier attempt already did everything below
    throw err;
  }
  await ctx.db
    .collection<IncidentDoc>(COLLECTIONS.incidents)
    .updateOne({ _id: incident._id }, { $set: { reportId: doc._id } });
  await ctx.live.publish({
    type: "report:ready",
    serverId: incident.serverId.toHexString(),
    incidentId: incident._id.toHexString(),
    report: reportToContract(doc),
  });
  await ctx.queues.alerts.add(
    JOB_NAMES.alerts,
    { incidentId: incident._id.toHexString() },
    { jobId: `alerts-${incident._id.toHexString()}` },
  );
  ctx.metrics.reports.inc({ source: report.source, confidence: report.confidence });
  return doc;
}
