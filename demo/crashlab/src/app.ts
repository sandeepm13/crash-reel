import type { Express } from "express";
import { createHttpApp, finalizeApp, type HttpMetrics, type Logger } from "@blackbox/shared/server";
import type { Config } from "./config.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  metrics: HttpMetrics;
}

export function buildApp({ config, logger, metrics }: AppDeps): Express {
  const app = createHttpApp({ logger, metrics, gitSha: config.GIT_SHA });
  return finalizeApp(app);
}
