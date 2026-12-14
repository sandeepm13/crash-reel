import {
  COLLECTIONS,
  createHttpApp,
  finalizeApp,
  type HttpMetrics,
  type Logger,
  type Queues,
  type ReadinessCheck,
  type RedisKeys,
  type ServerDoc,
} from "@blackbox/shared/server";
import express, { type Express } from "express";
import type { Redis } from "ioredis";
import type { Db } from "mongodb";
import { batchHandler, discoveryHandler, evidenceHandler } from "./agent-routes.js";
import { apiKeyAuth } from "./auth.js";
import { jsonBody } from "./body.js";
import type { Config } from "./config.js";
import { enrollHandler } from "./enroll.js";
import { createIngestMetrics } from "./ingest-metrics.js";
import { rateLimit } from "./rate-limit.js";

export const MAX_RAW_BYTES = 1024 * 1024;
export const MAX_INFLATED_BYTES = 5 * 1024 * 1024;
const MAX_ENROLL_BYTES = 16 * 1024;

export interface AppDeps {
  config: Config;
  logger: Logger;
  metrics: HttpMetrics;
  readiness: Record<string, ReadinessCheck>;
  redis: Redis;
  db: Db;
  queues: Queues;
  keys: RedisKeys;
  now?: () => Date;
}

export function buildApp(deps: AppDeps): Express {
  const { config, redis, keys } = deps;
  const now = deps.now ?? (() => new Date());
  const ingestMetrics = createIngestMetrics(deps.metrics.registry);
  const servers = deps.db.collection<ServerDoc>(COLLECTIONS.servers);
  const app = createHttpApp({
    logger: deps.logger,
    metrics: deps.metrics,
    gitSha: config.GIT_SHA,
    readiness: deps.readiness,
  });

  const v1 = express.Router();
  v1.post(
    "/enroll",
    rateLimit({
      redis,
      limit: config.ENROLL_RATE_LIMIT_PER_MINUTE,
      windowSeconds: 60,
      keyFor: (req) => keys.rateLimit("enroll", req.ip ?? "unknown"),
    }),
    jsonBody({ maxRawBytes: MAX_ENROLL_BYTES, maxInflatedBytes: MAX_ENROLL_BYTES }),
    enrollHandler({ servers, publisher: redis, metrics: ingestMetrics, now }),
  );

  // Order matters: check the key and the rate limit before reading up to 5 MB of body.
  const agent = [
    apiKeyAuth({
      redis,
      servers,
      keys,
      metrics: ingestMetrics,
      rateLimitPerMinute: config.INGEST_RATE_LIMIT_PER_MINUTE,
    }),
    jsonBody({ maxRawBytes: MAX_RAW_BYTES, maxInflatedBytes: MAX_INFLATED_BYTES }),
  ];
  const routeDeps = { queues: deps.queues, metrics: ingestMetrics, now };
  v1.post("/ingest", ...agent, batchHandler(routeDeps));
  v1.post("/discovery", ...agent, discoveryHandler(routeDeps));
  v1.post("/evidence", ...agent, evidenceHandler(routeDeps));
  app.use("/v1", v1);

  return finalizeApp(app);
}
