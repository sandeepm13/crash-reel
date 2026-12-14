import type { Logger, Queues, RedisKeys } from "@blackbox/shared/server";
import type { Redis } from "ioredis";
import type { Db } from "mongodb";
import type { Explainer } from "../ai/explainer.js";
import type { Deliver } from "../alerts/deliver.js";
import type { Rule } from "../diagnosis/rule-schema.js";
import type { LivePublisher } from "../live/publisher.js";
import type { WorkerMetrics } from "../worker-metrics.js";

export interface AiSettings {
  explainer: Explainer;
  /** 0 turns the AI off. */
  dailyLimitPerUser: number;
}

export interface AlertSettings {
  /** Decrypts channel targets (ALERTS_ENCRYPTION_KEY). */
  key: Buffer;
  /** Base URL for report links. */
  publicUrl: string;
  perHourPerUser: number;
  deliver: Deliver;
}

/** Everything a job processor needs; tests build one with fakes where useful. */
export interface JobContext {
  db: Db;
  redis: Redis;
  keys: RedisKeys;
  queues: Queues;
  live: LivePublisher;
  metrics: WorkerMetrics;
  logger: Logger;
  now: () => Date;
  offlineAfterSeconds: number;
  rules: Rule[];
  ai: AiSettings;
  alerts: AlertSettings;
}
