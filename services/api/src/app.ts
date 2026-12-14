import {
  createHttpApp,
  finalizeApp,
  type HttpMetrics,
  type Logger,
  type Queues,
  type ReadinessCheck,
  type RedisKeys,
} from "@blackbox/shared/server";
import express, { type Express } from "express";
import type { Redis } from "ioredis";
import type { Db } from "mongodb";
import type { Config } from "./config.js";
import { checkOrigin, requireJson, requireUser } from "./guards.js";
import { buildOpenApi, renderDocsPage } from "./openapi.js";
import { authRouter } from "./routes/auth.js";
import { channelsRouter } from "./routes/channels.js";
import { dataRouter } from "./routes/data.js";
import { incidentsRouter } from "./routes/incidents.js";
import { serversRouter } from "./routes/servers.js";
import type { SessionSettings } from "./session.js";
import { createStores } from "./stores.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  metrics: HttpMetrics;
  readiness: Record<string, ReadinessCheck>;
  redis: Redis;
  db: Db;
  queues: Queues;
  keys: RedisKeys;
  now?: () => Date;
}

const MAX_BODY_BYTES = 32 * 1024;

export function sessionSettings(config: Config): SessionSettings {
  return { secret: config.JWT_SECRET, secure: config.PUBLIC_URL.startsWith("https:") };
}

/** Origins allowed to change data and to open sockets: the dashboard's own. */
export function allowedOrigins(config: Config): string[] {
  return [new URL(config.PUBLIC_URL).origin];
}

export function buildApp(deps: AppDeps): Express {
  const { config, redis, keys } = deps;
  const now = deps.now ?? (() => new Date());
  const stores = createStores(deps.db);
  const session = sessionSettings(config);
  const app = createHttpApp({
    logger: deps.logger,
    metrics: deps.metrics,
    gitSha: config.GIT_SHA,
    readiness: deps.readiness,
  });

  const api = express.Router();
  api.use(checkOrigin(allowedOrigins(config)), requireJson, express.json({ limit: MAX_BODY_BYTES }));
  // Never cache API answers: they are per user and change constantly.
  api.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  api.use(
    "/auth",
    authRouter({
      stores,
      redis,
      keys,
      session,
      bcryptCost: config.BCRYPT_COST,
      loginMaxAttempts: config.LOGIN_MAX_ATTEMPTS,
      signupMaxPerHour: config.SIGNUP_MAX_PER_HOUR,
    }),
  );

  if (config.NODE_ENV === "development") {
    const spec = buildOpenApi(config.APP_NAME, config.GIT_SHA);
    api.get("/openapi.json", (_req, res) => void res.json(spec));
    api.get("/docs", (_req, res) => void res.type("html").send(renderDocsPage(spec, config.APP_NAME)));
  }

  // Everything below needs a signed-in user; requireUser is attached to each mount, not to /api,
  // so an unknown path is a plain 404 for everyone.
  const signedIn = requireUser(session, stores);
  const incidents = incidentsRouter({ stores, now });
  const servers = serversRouter({ stores, redis, keys, publicUrl: config.PUBLIC_URL, now });
  servers.use("/:id", dataRouter({ stores, now }));
  servers.use("/:id/incidents", incidents.perServer);
  api.use("/servers", signedIn, servers);
  api.use("/incidents", signedIn, incidents.byId);
  api.use(
    "/alert-channels",
    signedIn,
    channelsRouter({
      stores,
      redis,
      keys,
      queues: deps.queues,
      encryptionKey: config.ALERTS_ENCRYPTION_KEY,
      now,
    }),
  );
  app.use("/api", api);
  return finalizeApp(app);
}
