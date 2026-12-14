import { AppError, JOB_NAMES, v1 } from "@blackbox/shared";
import { jobIdFor, type Queues } from "@blackbox/shared/server";
import type { Queue } from "bullmq";
import type { Request, RequestHandler, Response } from "express";
import type { IngestMetrics } from "./ingest-metrics.js";

export interface AgentRouteDeps {
  queues: Queues;
  metrics: IngestMetrics;
  now: () => Date;
}

function assertOwnServer(res: Response, serverId: string): void {
  if (serverId !== res.locals.serverId) {
    throw new AppError("forbidden", "serverId does not match this API key.", 403);
  }
}

async function enqueue(
  deps: AgentRouteDeps,
  req: Request,
  queue: Queue,
  name: string,
  jobId: string,
  data: object,
  priority?: number,
): Promise<void> {
  try {
    // Same job id twice (an agent retrying after a lost reply) is a no-op in BullMQ.
    await queue.add(name, data, { jobId, ...(priority ? { priority } : {}) });
  } catch (err) {
    deps.metrics.enqueueFailures.inc({ queue: queue.name });
    req.log.error({ err, queue: queue.name }, "enqueue failed");
    throw new AppError("unavailable", "Could not accept the data right now; retry later.", 503);
  }
}

const ACCEPTED = { accepted: true } as const;

export function batchHandler(deps: AgentRouteDeps): RequestHandler {
  return async (req, res) => {
    const batch = v1.BatchSchema.parse(req.body);
    assertOwnServer(res, batch.serverId);
    const data = { ...batch, receivedAt: deps.now().toISOString() };
    await enqueue(
      deps,
      req,
      deps.queues.batches,
      JOB_NAMES.batch,
      jobIdFor("batch", batch.serverId, batch.sentAt),
      data,
    );
    res.status(202).json(ACCEPTED);
  };
}

export function discoveryHandler(deps: AgentRouteDeps): RequestHandler {
  return async (req, res) => {
    const discovery = v1.DiscoverySchema.parse(req.body);
    assertOwnServer(res, discovery.serverId);
    const data = { ...discovery, receivedAt: deps.now().toISOString() };
    const jobId = jobIdFor("discovery", discovery.serverId, discovery.sentAt);
    await enqueue(deps, req, deps.queues.batches, JOB_NAMES.discovery, jobId, data);
    res.status(202).json(ACCEPTED);
  };
}

/** Evidence is what a user is waiting on after a crash: it goes first. */
export const EVIDENCE_PRIORITY = 1;

export function evidenceHandler(deps: AgentRouteDeps): RequestHandler {
  return async (req, res) => {
    const bundle = v1.EvidenceBundleSchema.parse(req.body);
    assertOwnServer(res, bundle.serverId);
    const data = { ...bundle, receivedAt: deps.now().toISOString() };
    const jobId = jobIdFor("evidence", bundle.serverId, bundle.collectedAt);
    await enqueue(deps, req, deps.queues.evidence, JOB_NAMES.evidence, jobId, data, EVIDENCE_PRIORITY);
    res.status(202).json(ACCEPTED);
  };
}
