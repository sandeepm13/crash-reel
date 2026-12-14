import { JOB_NAMES } from "@blackbox/shared";
import type { BatchJobData, DiscoveryJobData } from "@blackbox/shared/server";
import { applyBreaches } from "../incidents/manager.js";
import { evaluateBatch } from "../incidents/thresholds.js";
import { pickLiveLines } from "../live/publisher.js";
import { markSeen, sweepOffline } from "../presence.js";
import { saveBatch } from "../storage/batches.js";
import { saveDiscovery } from "../storage/discovery.js";
import type { JobContext } from "./context.js";

export type BatchOutcome = "saved" | "duplicate";

/**
 * Stores a batch, then (best effort) updates presence, live views and threshold incidents.
 * The data is the part that must not be lost: once saved, a failure in the extras is logged
 * rather than retried, so a retry can't double-count errors or reopen incidents.
 */
export async function processBatch(
  ctx: JobContext,
  jobId: string,
  batch: BatchJobData,
): Promise<BatchOutcome> {
  if (!(await saveBatch(ctx.db, jobId, batch))) return "duplicate";
  try {
    await afterSave(ctx, batch);
  } catch (err) {
    ctx.logger.warn({ err, jobId, serverId: batch.serverId }, "batch saved, but follow-up work failed");
  }
  return "saved";
}

async function afterSave(ctx: JobContext, batch: BatchJobData): Promise<void> {
  const { serverId } = batch;
  await markSeen(ctx.db, ctx.live, serverId, new Date(batch.receivedAt));

  const latest = batch.metrics.reduce<(typeof batch.metrics)[number] | undefined>(
    (best, m) => (!best || m.t > best.t ? m : best),
    undefined,
  );
  if (latest) await ctx.live.publish({ type: "metrics", serverId, point: latest });
  if (batch.logs.length > 0)
    await ctx.live.publish({ type: "log", serverId, lines: pickLiveLines(batch.logs) });

  const { breaches, atMs } = await evaluateBatch({ redis: ctx.redis, keys: ctx.keys }, batch);
  if (atMs === null) return;
  await applyBreaches(ctx.db, ctx.live, serverId, breaches, new Date(atMs), {
    opened: async (incident) => {
      ctx.metrics.incidentsOpened.inc({ kind: "threshold", rule: incident.rule ?? "unknown" });
      ctx.logger.info({ serverId, rule: incident.rule }, "threshold incident opened");
      await ctx.queues.evidence.add(
        JOB_NAMES.thresholdReport,
        { incidentId: incident._id.toHexString() },
        { jobId: `threshold-report-${incident._id.toHexString()}` },
      );
    },
  });
}

export async function processDiscovery(ctx: JobContext, discovery: DiscoveryJobData): Promise<void> {
  await saveDiscovery(ctx.db, discovery);
  await markSeen(ctx.db, ctx.live, discovery.serverId, new Date(discovery.receivedAt));
}

export async function processOfflineCheck(ctx: JobContext): Promise<number> {
  return sweepOffline(ctx.db, ctx.live, ctx.now(), ctx.offlineAfterSeconds);
}
