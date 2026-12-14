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
import { allowedOrigins, buildApp, sessionSettings } from "./app.js";
import { configSchema } from "./config.js";
import { attachLive } from "./live.js";
import { createStores, ensureApiIndexes } from "./stores.js";

const SERVICE = "api";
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
const stores = createStores(mongo.db);
const live = attachLive({
  httpServer: server,
  redis: redis.redis,
  stores,
  session: sessionSettings(config),
  allowedOrigins: allowedOrigins(config),
  logger,
});

handleShutdown(logger, [
  // Sockets first: closing io also closes the HTTP server it is attached to.
  { name: "live", close: live.close },
  { name: "http", close: () => closeHttpServer(server) },
  { name: "queues", close: () => closeQueues(queues) },
  { name: "redis", close: redis.close },
  { name: "mongo", close: mongo.close },
]);

// Like the other services, start even if MongoDB is not up yet; the worker creates this index too.
await ensureApiIndexes(stores).catch((err: unknown) => logger.warn({ err }, "could not ensure indexes yet"));
await listen(server, config.API_PORT, logger);
