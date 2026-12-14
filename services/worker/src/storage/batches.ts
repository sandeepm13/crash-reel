import { createHash } from "node:crypto";
import type { v1 } from "@blackbox/shared";
import {
  COLLECTIONS,
  LOG_SEVERITY,
  type BatchJobData,
  type LogDoc,
  type MetricDoc,
  type ProcessDoc,
} from "@blackbox/shared/server";
import { MongoBulkWriteError, ObjectId, type Db } from "mongodb";

const DUPLICATE_KEY = 11000;

/** A stable id per (job, line): a retried job inserts the same ids, which MongoDB rejects. */
export function logId(jobId: string, index: number): ObjectId {
  return new ObjectId(createHash("sha1").update(`${jobId}#${index}`).digest().subarray(0, 12));
}

export function toLogDocs(jobId: string, serverId: ObjectId, lines: v1.LogLine[]): LogDoc[] {
  return lines.map((l, i) => ({
    _id: logId(jobId, i),
    t: new Date(l.t),
    serverId,
    source: l.source,
    level: l.level,
    sev: LOG_SEVERITY[l.level],
    line: l.line,
  }));
}

async function insertIgnoringDuplicates<T extends object>(db: Db, name: string, docs: T[]): Promise<void> {
  if (docs.length === 0) return;
  try {
    // ordered: false keeps going past a duplicate instead of stopping at the first one.
    await db.collection<T>(name).insertMany(docs as never[], { ordered: false });
  } catch (err) {
    const onlyDuplicates =
      err instanceof MongoBulkWriteError &&
      (Array.isArray(err.writeErrors) ? err.writeErrors : [err.writeErrors]).every(
        (e) => e.code === DUPLICATE_KEY,
      );
    if (!onlyDuplicates) throw err;
  }
}

export async function alreadyProcessed(db: Db, jobId: string): Promise<boolean> {
  return (
    (await db.collection(COLLECTIONS.processedJobs).countDocuments({ _id: jobId as never }, { limit: 1 })) > 0
  );
}

async function markProcessed(db: Db, jobId: string): Promise<void> {
  await db
    .collection<{ _id: string; at: Date }>(COLLECTIONS.processedJobs)
    .updateOne({ _id: jobId }, { $setOnInsert: { at: new Date() } }, { upsert: true });
}

/**
 * Saves one batch. Idempotent: logs have deterministic ids, and the job id is recorded once
 * everything is written, so a retry skips work already done. (Time-series collections cannot
 * enforce unique ids; a crash exactly between the metric insert and the marker can repeat one
 * point, which bucketed charts absorb.)
 * Returns false when the job had already been processed.
 */
export async function saveBatch(db: Db, jobId: string, batch: BatchJobData): Promise<boolean> {
  if (await alreadyProcessed(db, jobId)) return false;
  const serverId = new ObjectId(batch.serverId);
  const meta = { serverId };
  await insertIgnoringDuplicates(db, COLLECTIONS.logs, toLogDocs(jobId, serverId, batch.logs));
  await insertIgnoringDuplicates<MetricDoc>(
    db,
    COLLECTIONS.metrics,
    batch.metrics.map((m) => ({ ...m, t: new Date(m.t), meta })),
  );
  await insertIgnoringDuplicates<ProcessDoc>(
    db,
    COLLECTIONS.processes,
    batch.processes.map((p) => ({ t: new Date(p.t), meta, top: p.top })),
  );
  await markProcessed(db, jobId);
  return true;
}
