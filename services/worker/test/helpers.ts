import { v1 } from "@blackbox/shared";
import {
  COLLECTIONS,
  createLogger,
  createMetrics,
  createQueues,
  redisKeys,
  type BatchJobData,
  type ServerDoc,
} from "@blackbox/shared/server";
import { readFixture, testConnections, uniqueName } from "@blackbox/shared/testing";
import { Redis } from "ioredis";
import { MongoClient, ObjectId } from "mongodb";
import { createMockExplainer, type ExplainInput, type ExplainResult } from "../src/ai/explainer.js";
import type { Target } from "../src/alerts/deliver.js";
import type { AlertMessage } from "../src/alerts/format.js";
import { loadRules } from "../src/diagnosis/loader.js";
import { fileURLToPath } from "node:url";
import { setupDatabase } from "../src/db/setup.js";
import type { JobContext } from "../src/jobs/context.js";
import type { LivePublisher } from "../src/live/publisher.js";
import { createWorkerMetrics } from "../src/worker-metrics.js";

export const ALERT_KEY = Buffer.alloc(32, 7);
export interface Delivery {
  target: Target;
  message: AlertMessage;
  severity: v1.Severity;
}

/** Fakes the network edges (AI and alert delivery); tests replace the behaviour per case. */
export interface Hooks {
  explain: (input: ExplainInput) => Promise<ExplainResult>;
  deliver: (delivery: Delivery) => Promise<void>;
}

export interface TestWorld {
  hooks: Hooks;
  resetHooks: () => void;
  explained: ExplainInput[];
  delivered: Delivery[];
  ctx: JobContext;
  events: v1.LiveEvent[];
  mongo: MongoClient;
  close: () => Promise<void>;
  queues: ReturnType<typeof createQueues>;
}

/** A fresh database and Redis prefix per test file, with a live publisher that records events. */
export async function createWorld(): Promise<TestWorld> {
  const { mongoUri, redisUrl } = testConnections();
  const mongo = await new MongoClient(mongoUri).connect();
  const db = mongo.db(uniqueName("worker"));
  await setupDatabase(db);
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const keys = redisKeys(uniqueName("w"));
  const queues = createQueues(redis, keys.bullPrefix);
  const events: v1.LiveEvent[] = [];
  const explained: ExplainInput[] = [];
  const delivered: Delivery[] = [];
  const mock = createMockExplainer();
  const hooks: Hooks = {
    explain: async (input) => (explained.push(input), mock.explain(input)),
    deliver: async (d) => void delivered.push(d),
  };
  const defaultHooks = { ...hooks };
  const live: LivePublisher = {
    async publish(event) {
      events.push(v1.LiveEventSchema.parse(event)); // the same contract check as production
    },
  };
  const ctx: JobContext = {
    db,
    redis,
    keys,
    live,
    metrics: createWorkerMetrics(createMetrics("worker").registry, queues),
    logger: createLogger("worker", "silent"),
    now: () => new Date(),
    offlineAfterSeconds: 60,
    queues,
    rules: loadRules(fileURLToPath(new URL("../rules", import.meta.url))),
    ai: { explainer: { explain: (input) => hooks.explain(input) }, dailyLimitPerUser: 20 },
    alerts: {
      key: ALERT_KEY,
      publicUrl: "https://blackbox.test",
      perHourPerUser: 10,
      deliver: (target, message, severity) => hooks.deliver({ target, message, severity }),
    },
  };
  return {
    ctx,
    hooks,
    resetHooks: () => void Object.assign(hooks, defaultHooks),
    explained,
    delivered,
    events,
    mongo,
    queues,
    close: async () => {
      await Promise.all(Object.values(queues).map((q) => q.close()));
      await db.dropDatabase();
      await mongo.close();
      await redis.quit();
    },
  };
}

export async function insertServer(world: TestWorld, status: v1.ServerStatus = "pending"): Promise<string> {
  const _id = new ObjectId();
  await world.ctx.db.collection<ServerDoc>(COLLECTIONS.servers).insertOne({
    _id,
    userId: new ObjectId(),
    name: "web-01",
    status,
    createdAt: new Date(),
  });
  return _id.toHexString();
}

const T0 = Date.parse("2026-03-01T14:00:00.000Z");

/** A batch with one metric point at T0 + `second`, overriding any metric values. */
export function batchAt(
  serverId: string,
  second: number,
  values: Partial<v1.MetricPoint> = {},
  logs: v1.LogLine[] = [],
): BatchJobData {
  const t = new Date(T0 + second * 1000).toISOString();
  const base = readFixture("batch.json") as v1.Batch;
  return {
    serverId,
    sentAt: t,
    receivedAt: t,
    metrics: [{ ...base.metrics[0]!, t, ...values }],
    processes: [],
    logs,
  };
}

export function errorLines(second: number, count: number, source = "crashlab.service"): v1.LogLine[] {
  const t = new Date(T0 + second * 1000).toISOString();
  return Array.from({ length: count }, (_, i) => ({ t, source, level: "error", line: `Error: boom ${i}` }));
}

export const jobId = (serverId: string, second: number) => `batch-${serverId}-${T0 + second * 1000}`;
export { T0 };
