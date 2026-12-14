import { Queue, type JobsOptions } from "bullmq";
import type { Redis } from "ioredis";
import { QUEUES, type QueueName } from "../constants.js";
import type { v1 } from "../index.js";

/**
 * Retries with backoff, and failed jobs kept for inspection (not deleted). Completed jobs are
 * kept for an hour so a retried upload with the same job id is recognised as a duplicate.
 */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: "exponential", delay: 1_000 },
  removeOnComplete: { age: 3_600, count: 50_000 },
  removeOnFail: false,
};

export function createQueue(name: QueueName, connection: Redis, prefix: string): Queue {
  return new Queue(name, { connection, prefix, defaultJobOptions: DEFAULT_JOB_OPTIONS });
}

export type Queues = Record<QueueName, Queue>;

export function createQueues(connection: Redis, prefix: string): Queues {
  return {
    batches: createQueue(QUEUES.batches, connection, prefix),
    evidence: createQueue(QUEUES.evidence, connection, prefix),
    explain: createQueue(QUEUES.explain, connection, prefix),
    alerts: createQueue(QUEUES.alerts, connection, prefix),
  };
}

export async function closeQueues(queues: Queues): Promise<void> {
  await Promise.all(Object.values(queues).map((q) => q.close()));
}

/** BullMQ forbids ":" in custom ids, so ISO times become epoch milliseconds. */
export function jobIdFor(kind: string, serverId: string, isoTime: string): string {
  return `${kind}-${serverId}-${Date.parse(isoTime)}`;
}

/** What ingest puts on the queues: the agent's payload plus when ingest received it. */
export type BatchJobData = v1.Batch & { receivedAt: string };
export type DiscoveryJobData = v1.Discovery & { receivedAt: string };
export type EvidenceJobData = v1.EvidenceBundle & { receivedAt: string };
