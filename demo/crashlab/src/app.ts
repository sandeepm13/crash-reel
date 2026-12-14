import type { Express } from "express";
import { z } from "zod";
import { AppError } from "@blackbox/shared";
import { createHttpApp, finalizeApp, type HttpMetrics, type Logger } from "@blackbox/shared/server";
import type { Config } from "./config.js";
import { cpu, crash, dbDown, leak, logStorm, missingEnv, type ChaosEnv } from "./scenarios.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  metrics: HttpMetrics;
  /** Replaceable in tests so nothing really exits or loops. */
  env?: Partial<Omit<ChaosEnv, "logger" | "leakLimitMb">>;
}

const CpuQuery = z.object({ seconds: z.coerce.number().int().min(1).max(600).default(60) });

/** Waits a moment so the HTTP answer reaches the client before the process dies. */
const EXIT_DELAY_MS = 200;

export function buildApp({ config, logger, metrics, env }: AppDeps): Express {
  const app = createHttpApp({ logger, metrics, gitSha: config.GIT_SHA });

  const chaos: ChaosEnv = {
    logger,
    leakLimitMb: config.CRASHLAB_LEAK_LIMIT_MB,
    exit: env?.exit ?? ((code) => setTimeout(() => process.exit(code), EXIT_DELAY_MS)),
    setInterval:
      env?.setInterval ??
      ((fn, ms) => {
        const timer = setInterval(fn, ms);
        return () => clearInterval(timer);
      }),
  };
  const started = (scenario: string, note: string) => ({ scenario, started: true, note });

  app.get("/", (_req, res) => {
    res.json({
      app: "crashlab",
      note: "Demo app that misbehaves on purpose. Each route starts one problem.",
      scenarios: ["/leak", "/cpu?seconds=60", "/crash", "/log-storm", "/db-down", "/missing-env"],
    });
  });

  app.get("/leak", (_req, res) => {
    leak(chaos);
    res.status(202).json(started("leak", "Memory grows about 20 MB per second until the process is killed."));
  });

  app.get("/cpu", (req, res) => {
    const parsed = CpuQuery.safeParse(req.query);
    if (!parsed.success)
      throw new AppError("validation_failed", "seconds must be a whole number from 1 to 600", 400);
    cpu(chaos, parsed.data.seconds);
    res.status(202).json(started("cpu", `One CPU core is busy for ${parsed.data.seconds} seconds.`));
  });

  app.get("/crash", (_req, res) => {
    res.status(202).json(started("crash", "Logs a fatal error and exits with code 1."));
    crash(chaos);
  });

  app.get("/log-storm", (_req, res) => {
    logStorm(chaos);
    res.status(202).json(started("log-storm", "500 error lines per second for 30 seconds."));
  });

  app.get("/db-down", (_req, res) => {
    dbDown(chaos);
    res.status(202).json(started("db-down", "Logs database connection errors, then exits."));
  });

  app.get("/missing-env", (_req, res) => {
    res.status(202).json(started("missing-env", "Logs the missing setting and exits with code 1."));
    missingEnv(chaos);
  });

  return finalizeApp(app);
}
