import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { ZodError } from "zod";
import { AppError, type ErrorBody } from "../errors.js";
import type { Logger } from "./logger.js";
import type { HttpMetrics } from "./metrics.js";

/** A readiness check resolves when its dependency is usable and throws otherwise. */
export type ReadinessCheck = () => Promise<void>;

export interface HttpAppOptions {
  logger: Logger;
  metrics: HttpMetrics;
  gitSha: string;
  readiness?: Record<string, ReadinessCheck>;
}

const READINESS_TIMEOUT_MS = 2_000;
const REQUEST_ID = /^[\w-]{8,64}$/;

function withTimeout(check: ReadinessCheck): Promise<void> {
  return Promise.race([
    check(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), READINESS_TIMEOUT_MS)),
  ]);
}

function requestMetrics(metrics: HttpMetrics): RequestHandler {
  return (req, res, next) => {
    const end = metrics.duration.startTimer();
    res.on("finish", () => {
      // The route pattern (not the raw URL) keeps label cardinality bounded.
      const route = req.route?.path ? `${req.baseUrl}${String(req.route.path)}` : "unmatched";
      const labels = { method: req.method, route, status: String(res.statusCode) };
      metrics.requests.inc(labels);
      end(labels);
    });
    next();
  };
}

/**
 * Express app with the routes every service must have (/healthz, /readyz, /version,
 * /metrics), request ids, JSON logs and security headers. Add routes, then call finalizeApp.
 */
export function createHttpApp(options: HttpAppOptions): Express {
  const { logger, metrics, gitSha, readiness = {} } = options;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers["x-request-id"];
        const id = typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader("x-request-id", id);
        return id;
      },
      // Log only what we need: never headers or bodies, which can carry secrets.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url.split("?")[0],
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => ["/healthz", "/readyz", "/metrics"].includes(req.url ?? "") },
    }),
  );
  app.use(requestMetrics(metrics));

  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.get("/readyz", async (_req, res) => {
    const entries = await Promise.all(
      Object.entries(readiness).map(async ([name, check]) => {
        try {
          await withTimeout(check);
          return [name, "ok"] as const;
        } catch {
          return [name, "unavailable"] as const;
        }
      }),
    );
    const checks = Object.fromEntries(entries);
    const ready = entries.every(([, state]) => state === "ok");
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready", checks });
  });
  app.get("/version", (_req, res) => {
    res.json({ gitSha });
  });
  app.get("/metrics", async (_req, res) => {
    res.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  });
  return app;
}

/** Turns any thrown error into the standard error shape. Never sends stack traces. */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  let error: AppError;
  if (err instanceof AppError) {
    error = err;
  } else if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    error = new AppError("validation_failed", "The request is not valid.", 400, details);
  } else if (isBodyParserError(err)) {
    error =
      err.type === "entity.too.large"
        ? new AppError("payload_too_large", "The request body is too large.", 413)
        : new AppError("bad_request", "The request body could not be read.", err.status ?? 400);
  } else {
    req.log.error({ err }, "unhandled error");
    error = new AppError("internal", "Something went wrong on our side.", 500);
  }
  if (res.headersSent) return;
  const send = () => {
    if (!res.headersSent) res.status(error.httpStatus).json(error.toBody() satisfies ErrorBody);
  };
  if (req.complete || req.readableEnded) return send();
  // Rejected before the body was read (bad key, too large). Node resets the connection if we
  // answer mid-upload, so drain the body (discarding it, no memory used) and answer at the end.
  // A client that never finishes gets the answer after DRAIN_LIMIT_MS on a closing connection.
  const timer = setTimeout(() => {
    res.setHeader("Connection", "close");
    send();
  }, DRAIN_LIMIT_MS);
  req.once("end", () => {
    clearTimeout(timer);
    send();
  });
  req.once("error", () => clearTimeout(timer));
  req.resume();
};

const DRAIN_LIMIT_MS = 5_000;

interface BodyParserError {
  type: string;
  status?: number;
}

function isBodyParserError(err: unknown): err is BodyParserError {
  return typeof err === "object" && err !== null && typeof (err as { type?: unknown }).type === "string";
}

const notFound: RequestHandler = (_req, _res, next) => {
  next(new AppError("not_found", "Not found.", 404));
};

/** Adds the 404 and error handlers; call after all routes are registered. */
export function finalizeApp(app: Express): Express {
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
