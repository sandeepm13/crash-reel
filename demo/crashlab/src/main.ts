import { createServer } from "node:http";
import { loadConfigOrExit } from "@blackbox/shared";
import {
  closeHttpServer,
  createLogger,
  createMetrics,
  handleShutdown,
  listen,
} from "@blackbox/shared/server";
import { buildApp } from "./app.js";
import { configSchema } from "./config.js";

const SERVICE = "crashlab";
const config = loadConfigOrExit(configSchema, SERVICE);
const logger = createLogger(SERVICE, config.LOG_LEVEL);
const server = createServer(buildApp({ config, logger, metrics: createMetrics(SERVICE) }));

handleShutdown(logger, [{ name: "http", close: () => closeHttpServer(server) }]);
await listen(server, config.CRASHLAB_PORT, logger);
