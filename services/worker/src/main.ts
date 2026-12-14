import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { loadConfigOrExit } from "@blackbox/shared";
import {
  closeHttpServer,
  closeQueues,
  createLogger,
  createMetrics,
  createMongo,
  createQueues,
  createRedis,
  handleShutdown,
  listen,
  redisKeys,
} from "@blackbox/shared/server";
import { createClaudeComplete } from "./ai/claude.js";
import { createClaudeExplainer, createMockExplainer, type Explainer } from "./ai/explainer.js";
import { createDeliver, createSmtpTransport } from "./alerts/deliver.js";
import { buildApp } from "./app.js";
import { configSchema } from "./config.js";
import { RuleFileError, loadRules } from "./diagnosis/loader.js";
import { startWorkers } from "./jobs/runner.js";
import { createLivePublisher } from "./live/publisher.js";
import { createWorkerMetrics } from "./worker-metrics.js";

const SERVICE = "worker";
const config = loadConfigOrExit(configSchema, SERVICE);
const logger = createLogger(SERVICE, config.LOG_LEVEL);

// A broken rule file stops startup with a message naming the file and the problem.
const rulesDir = config.RULES_DIR ?? fileURLToPath(new URL("../rules", import.meta.url));
let rules;
try {
  rules = loadRules(rulesDir);
} catch (err) {
  if (!(err instanceof RuleFileError)) throw err;
  console.error(`${SERVICE}: ${err.message}`);
  process.exit(1);
}

const metrics = createMetrics(SERVICE);
const mongo = createMongo(config.MONGODB_URI, logger);
const redis = createRedis(config.REDIS_URL, logger);
// BullMQ workers block on Redis while waiting for jobs, so they get their own connection.
const workerRedis = createRedis(config.REDIS_URL, logger, "worker");
const keys = redisKeys(config.REDIS_PREFIX);
const queues = createQueues(redis.redis, keys.bullPrefix);

const explainer: Explainer =
  config.AI_MODE === "real"
    ? createClaudeExplainer(
        createClaudeComplete({
          model: config.AI_MODEL,
          effort: config.AI_EFFORT,
          timeoutMs: config.AI_TIMEOUT_MS,
        }),
        logger,
      )
    : createMockExplainer();
if (config.AI_MODE === "real") {
  // Server-side fallbacks are on: if the safety system declines a request on the main model,
  // the API answers with another model instead of failing the report.
  logger.info(
    { model: config.AI_MODEL, fallbacks: "default", dailyLimitPerUser: config.AI_DAILY_LIMIT_PER_USER },
    "AI explainer: real",
  );
} else {
  logger.info("AI explainer: mock (set AI_MODE=real to use Claude)");
}

const mail = config.SMTP_HOST
  ? createSmtpTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      user: config.SMTP_USER,
      pass: config.SMTP_PASS,
    })
  : undefined;

const server = createServer(
  buildApp({ config, logger, metrics, readiness: { mongo: mongo.ping, redis: redis.ping } }),
);
const workers = await startWorkers(
  {
    db: mongo.db,
    redis: redis.redis,
    keys,
    queues,
    live: createLivePublisher(redis.redis, logger),
    metrics: createWorkerMetrics(metrics.registry, queues),
    logger,
    now: () => new Date(),
    offlineAfterSeconds: config.OFFLINE_AFTER_SECONDS,
    rules,
    ai: { explainer, dailyLimitPerUser: config.AI_DAILY_LIMIT_PER_USER },
    alerts: {
      key: config.ALERTS_ENCRYPTION_KEY,
      publicUrl: config.PUBLIC_URL,
      perHourPerUser: config.ALERTS_PER_HOUR_PER_USER,
      deliver: createDeliver({ ...(mail ? { mail } : {}), mailFrom: config.SMTP_FROM }),
    },
  },
  queues,
  workerRedis.redis,
  { prefix: keys.bullPrefix, concurrency: config.WORKER_CONCURRENCY },
);

handleShutdown(logger, [
  { name: "workers", close: workers.close }, // stop taking jobs, finish the ones in progress
  { name: "http", close: () => closeHttpServer(server) },
  { name: "queues", close: () => closeQueues(queues) },
  { name: "redis", close: async () => (await workerRedis.close(), await redis.close()) },
  { name: "mongo", close: mongo.close },
]);

await listen(server, config.METRICS_PORT, logger);
logger.info({ concurrency: config.WORKER_CONCURRENCY, rules: rules.length }, "worker started");
