import { JOB_NAMES, QUEUES } from "@blackbox/shared";
import type { BatchJobData, DiscoveryJobData, EvidenceJobData, Queues } from "@blackbox/shared/server";
import { Worker, type Job } from "bullmq";
import type { Redis } from "ioredis";
import { processAlerts, processTestAlert, type AlertsJobData, type TestAlertJobData } from "./alerts.js";
import { processBatch, processDiscovery, processOfflineCheck } from "./batches.js";
import type { JobContext } from "./context.js";
import { processEvidence, processThresholdReport, type ThresholdReportJobData } from "./evidence.js";
import { processExplain, type ExplainJobData } from "./explain.js";

export const OFFLINE_CHECK_JOB = "offline-check";
export const OFFLINE_CHECK_EVERY_MS = 30_000;

async function handleBatchesJob(ctx: JobContext, job: Job): Promise<unknown> {
  switch (job.name) {
    case JOB_NAMES.batch:
      return processBatch(ctx, job.id ?? `anon-${job.timestamp}`, job.data as BatchJobData);
    case JOB_NAMES.discovery:
      return processDiscovery(ctx, job.data as DiscoveryJobData);
    case OFFLINE_CHECK_JOB:
      return processOfflineCheck(ctx);
    default:
      throw new Error(`unknown job name "${job.name}" on the batches queue`);
  }
}

async function handleAlertsJob(ctx: JobContext, job: Job): Promise<unknown> {
  switch (job.name) {
    case JOB_NAMES.alerts:
      return processAlerts(ctx, job.data as AlertsJobData);
    case JOB_NAMES.testAlert:
      return processTestAlert(ctx, job.data as TestAlertJobData);
    default:
      throw new Error(`unknown job name "${job.name}" on the alerts queue`);
  }
}

async function handleEvidenceJob(ctx: JobContext, job: Job): Promise<unknown> {
  switch (job.name) {
    case JOB_NAMES.evidence:
      return processEvidence(ctx, job.id ?? `anon-${job.timestamp}`, job.data as EvidenceJobData);
    case JOB_NAMES.thresholdReport:
      return processThresholdReport(ctx, job.data as ThresholdReportJobData);
    default:
      throw new Error(`unknown job name "${job.name}" on the evidence queue`);
  }
}

/** Wraps a processor with timing and outcome metrics, and logs jobs that have used every retry. */
function instrument(worker: Worker, ctx: JobContext): Worker {
  worker.on("completed", (job) =>
    ctx.metrics.jobs.inc({ queue: job.queueName, name: job.name, status: "ok" }),
  );
  worker.on("failed", (job, err) => {
    if (!job) return;
    ctx.metrics.jobs.inc({ queue: job.queueName, name: job.name, status: "failed" });
    const final = job.attemptsMade >= (job.opts.attempts ?? 1);
    // Failed jobs stay in Redis (removeOnFail: false) so they can be inspected and retried.
    (final ? ctx.logger.error : ctx.logger.warn).call(
      ctx.logger,
      { err, jobId: job.id, queue: job.queueName, attempt: job.attemptsMade },
      final ? "job failed for good" : "job failed, will retry",
    );
  });
  worker.on("error", (err) => ctx.logger.error({ err }, "worker error"));
  return worker;
}

export interface RunningWorkers {
  close: () => Promise<void>;
}

export async function startWorkers(
  ctx: JobContext,
  queues: Queues,
  connection: Redis,
  options: { prefix: string; concurrency: number },
): Promise<RunningWorkers> {
  // Every replica upserts the same scheduler; BullMQ keeps exactly one.
  await queues.batches.upsertJobScheduler(
    OFFLINE_CHECK_JOB,
    { every: OFFLINE_CHECK_EVERY_MS },
    { name: OFFLINE_CHECK_JOB },
  );

  const start = (queue: string, handle: (job: Job) => Promise<unknown>, concurrency: number) =>
    instrument(
      new Worker(
        queue,
        async (job) => {
          const end = ctx.metrics.jobSeconds.startTimer({ queue: job.queueName, name: job.name });
          try {
            return await handle(job);
          } finally {
            end();
          }
        },
        { connection, prefix: options.prefix, concurrency },
      ),
      ctx,
    );

  const workers = [
    start(QUEUES.batches, (job) => handleBatchesJob(ctx, job), options.concurrency),
    start(QUEUES.evidence, (job) => handleEvidenceJob(ctx, job), Math.min(options.concurrency, 5)),
    // The AI is slow and costs money: a small pool is plenty.
    start(QUEUES.explain, (job) => processExplain(ctx, job.data as ExplainJobData), 2),
    start(QUEUES.alerts, (job) => handleAlertsJob(ctx, job), 5),
  ];
  return {
    // close() waits for jobs in progress to finish, which is the graceful part of shutdown.
    close: async () => void (await Promise.all(workers.map((w) => w.close()))),
  };
}
