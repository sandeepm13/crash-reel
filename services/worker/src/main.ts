import { createServer } from "node:http";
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
import { buildApp } from "./app.js";
import { configSchema } from "./config.js";
import { startWorkers } from "./jobs/runner.js";
import { createLivePublisher } from "./live/publisher.js";
import { createWorkerMetrics } from "./worker-metrics.js";

const SERVICE = "worker";
const config = loadConfigOrExit(configSchema, SERVICE);
const logger = createLogger(SERVICE, config.LOG_LEVEL);
const metrics = createMetrics(SERVICE);
const mongo = createMongo(config.MONGODB_URI, logger);
const redis = createRedis(config.REDIS_URL, logger);
// BullMQ workers block on Redis while waiting for jobs, so they get their own connection.
const workerRedis = createRedis(config.REDIS_URL, logger, "worker");
const keys = redisKeys(config.REDIS_PREFIX);
const queues = createQueues(redis.redis, keys.bullPrefix);

const server = createServer(
  buildApp({ config, logger, metrics, readiness: { mongo: mongo.ping, redis: redis.ping } }),
);
const workers = await startWorkers(
  {
    db: mongo.db,
    redis: redis.redis,
    keys,
    live: createLivePublisher(redis.redis, logger),
    metrics: createWorkerMetrics(metrics.registry, queues),
    logger,
    now: () => new Date(),
    offlineAfterSeconds: config.OFFLINE_AFTER_SECONDS,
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
logger.info({ concurrency: config.WORKER_CONCURRENCY }, "worker started");
