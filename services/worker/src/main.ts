import { createServer } from "node:http";
import { loadConfigOrExit } from "@blackbox/shared";
import {
  closeHttpServer,
  createLogger,
  createMetrics,
  createMongo,
  createRedis,
  handleShutdown,
  listen,
} from "@blackbox/shared/server";
import { buildApp } from "./app.js";
import { configSchema } from "./config.js";

const SERVICE = "worker";
const config = loadConfigOrExit(configSchema, SERVICE);
const logger = createLogger(SERVICE, config.LOG_LEVEL);
const metrics = createMetrics(SERVICE);
const mongo = createMongo(config.MONGODB_URI, logger);
const redis = createRedis(config.REDIS_URL, logger);

const app = buildApp({ config, logger, metrics, readiness: { mongo: mongo.ping, redis: redis.ping } });
const server = createServer(app);

handleShutdown(logger, [
  { name: "http", close: () => closeHttpServer(server) },
  { name: "redis", close: redis.close },
  { name: "mongo", close: mongo.close },
]);

await listen(server, config.METRICS_PORT, logger);
