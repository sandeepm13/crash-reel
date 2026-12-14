import type { Server } from "node:http";
import { SHUTDOWN_GRACE_MS } from "../constants.js";
import type { Logger } from "./logger.js";

export interface ShutdownStep {
  name: string;
  close: () => Promise<void>;
}

export function listen(server: Server, port: number, logger: Logger): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      logger.info({ port }, "listening");
      resolve();
    });
  });
}

/** Stops accepting connections and resolves once in-flight requests finish. */
export function closeHttpServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
    // Keep-alive sockets with no request in flight would otherwise hold close() open.
    server.closeIdleConnections();
  });
}

/**
 * On SIGTERM or SIGINT, runs the steps in order (stop intake first, connections last),
 * then exits 0. If they take longer than the grace period, exits 1 so the orchestrator
 * knows the shutdown was not clean.
 */
export function handleShutdown(logger: Logger, steps: ShutdownStep[], graceMs = SHUTDOWN_GRACE_MS): void {
  let shuttingDown = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutdown started");
    const timer = setTimeout(() => {
      logger.error({ graceMs }, "shutdown timed out");
      process.exit(1);
    }, graceMs);
    timer.unref();
    for (const step of steps) {
      try {
        await step.close();
        logger.info({ step: step.name }, "closed");
      } catch (err) {
        logger.error({ err, step: step.name }, "close failed");
      }
    }
    logger.info("shutdown complete");
    logger.flush?.();
    process.exit(0);
  };
  process.once("SIGTERM", (s) => void shutdown(s));
  process.once("SIGINT", (s) => void shutdown(s));
}
