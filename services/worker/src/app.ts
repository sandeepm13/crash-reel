import {
  createHttpApp,
  finalizeApp,
  type HttpMetrics,
  type Logger,
  type ReadinessCheck,
} from "@blackbox/shared/server";
import type { Express } from "express";
import type { Config } from "./config.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  metrics: HttpMetrics;
  readiness: Record<string, ReadinessCheck>;
}

/** The worker serves only /healthz, /readyz, /version and /metrics; its real work is on queues. */
export function buildApp({ config, logger, metrics, readiness }: AppDeps): Express {
  return finalizeApp(createHttpApp({ logger, metrics, gitSha: config.GIT_SHA, readiness }));
}
