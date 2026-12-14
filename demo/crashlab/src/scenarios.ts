import { Worker } from "node:worker_threads";
import type { Logger } from "@blackbox/shared/server";

/** Everything a scenario needs from the outside, so tests can replace the clock and the exit. */
export interface ChaosEnv {
  logger: Logger;
  exit: (code: number) => void;
  /** Stops any repeating work when the process is about to end. */
  setInterval: (fn: () => void, ms: number) => () => void;
  /** Largest amount /leak may hold before it stops, so a developer laptop is never at risk. */
  leakLimitMb: number;
}

const MB = 1024 * 1024;

/** Grows memory by `mbPerSecond` every second until killed (or until the safety limit). */
export function leak(env: ChaosEnv, mbPerSecond = 20): void {
  const held: Buffer[] = [];
  let heldMb = 0;
  env.logger.warn({ scenario: "leak", mbPerSecond }, "leak started: memory will keep growing");
  const stop = env.setInterval(() => {
    // fill(1) touches every page; an untouched allocation would not count as used memory.
    held.push(Buffer.alloc(mbPerSecond * MB, 1));
    heldMb += mbPerSecond;
    env.logger.warn({ scenario: "leak", heldMb }, `leak: holding ${heldMb} MB`);
    if (heldMb >= env.leakLimitMb) {
      stop();
      env.logger.fatal({ scenario: "leak", heldMb }, "leak: safety limit reached, stopping");
      env.exit(1);
    }
  }, 1000);
}

/** Burns one CPU core for `seconds` on a worker thread, so /healthz keeps answering meanwhile. */
export function cpu(env: ChaosEnv, seconds: number): void {
  env.logger.warn({ scenario: "cpu", seconds }, `cpu: busy loop for ${seconds} s`);
  const worker = new Worker(
    "const end = Date.now() + workerData * 1000; while (Date.now() < end) { Math.sqrt(Math.random()); }",
    { eval: true, workerData: seconds },
  );
  worker.on("exit", () => env.logger.info({ scenario: "cpu" }, "cpu: busy loop finished"));
}

/** Logs a fatal error and exits with code 1, like an app with an unhandled exception. */
export function crash(env: ChaosEnv): void {
  env.logger.fatal(
    { scenario: "crash" },
    "Unhandled exception: TypeError: Cannot read properties of undefined (reading 'id') at handleOrder (orders.js:88)",
  );
  env.exit(1);
}

/** 500 error lines a second for 30 s. */
export function logStorm(env: ChaosEnv, seconds = 30, linesPerSecond = 500): void {
  env.logger.warn({ scenario: "log-storm" }, "log-storm started");
  const perTick = Math.round(linesPerSecond / 10);
  let ticks = 0;
  const stop = env.setInterval(() => {
    for (let i = 0; i < perTick; i++) {
      env.logger.error({ scenario: "log-storm" }, "payment gateway error: upstream timed out after 30000 ms");
    }
    ticks += 1;
    if (ticks >= seconds * 10) {
      stop();
      env.logger.info({ scenario: "log-storm" }, "log-storm finished");
    }
  }, 100);
}

/** Pretends the database is gone: the same connection error over and over, then exit. */
export function dbDown(env: ChaosEnv, attempts = 10): void {
  let attempt = 0;
  const stop = env.setInterval(() => {
    attempt += 1;
    env.logger.error(
      { scenario: "db-down", attempt },
      "MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017",
    );
    if (attempt >= attempts) {
      stop();
      env.logger.fatal({ scenario: "db-down" }, "Giving up: the database is unreachable");
      env.exit(1);
    }
  }, 500);
}

/** Exits at startup the way an app does when a required setting is missing. */
export function missingEnv(env: ChaosEnv): void {
  env.logger.fatal({ scenario: "missing-env" }, "Missing required setting DATABASE_URL");
  env.exit(1);
}
