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

const SERVICE = "ingest";
const config = loadConfigOrExit(configSchema, SERVICE);
const logger = createLogger(SERVICE, config.LOG_LEVEL);
const metrics = createMetrics(SERVICE);
const mongo = createMongo(config.MONGODB_URI, logger);
const redis = createRedis(config.REDIS_URL, logger);
const keys = redisKeys(config.REDIS_PREFIX);
const queues = createQueues(redis.redis, keys.bullPrefix);

const app = buildApp({
  config,
  logger,
  metrics,
  readiness: { mongo: mongo.ping, redis: redis.ping },
  redis: redis.redis,
  db: mongo.db,
  queues,
  keys,
});
const server = createServer(app);
// Agents send every 5 s over keep-alive; keep idle sockets a bit longer than that interval.
server.keepAliveTimeout = 65_000;

handleShutdown(logger, [
  { name: "http", close: () => closeHttpServer(server) },
  { name: "queues", close: () => closeQueues(queues) },
  { name: "redis", close: redis.close },
  { name: "mongo", close: mongo.close },
]);

await listen(server, config.INGEST_PORT, logger);
