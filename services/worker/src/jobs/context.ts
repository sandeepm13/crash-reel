import type { Logger, RedisKeys } from "@blackbox/shared/server";
import type { Redis } from "ioredis";
import type { Db } from "mongodb";
import type { LivePublisher } from "../live/publisher.js";
import type { WorkerMetrics } from "../worker-metrics.js";

/** Everything a job processor needs; tests build one with fakes where useful. */
export interface JobContext {
  db: Db;
  redis: Redis;
  keys: RedisKeys;
  live: LivePublisher;
  metrics: WorkerMetrics;
  logger: Logger;
  now: () => Date;
  offlineAfterSeconds: number;
}
