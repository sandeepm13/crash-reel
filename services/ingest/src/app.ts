import type { Express } from "express";
import {
  createHttpApp,
  finalizeApp,
  type HttpMetrics,
  type Logger,
  type ReadinessCheck,
} from "@blackbox/shared/server";
import type { Config } from "./config.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  metrics: HttpMetrics;
  readiness: Record<string, ReadinessCheck>;
}

export function buildApp({ config, logger, metrics, readiness }: AppDeps): Express {
  const app = createHttpApp({ logger, metrics, gitSha: config.GIT_SHA, readiness });
  return finalizeApp(app);
}
