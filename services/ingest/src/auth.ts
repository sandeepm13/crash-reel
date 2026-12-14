import { AppError } from "@blackbox/shared";
import {
  API_KEY_PATTERN,
  hexDigestsEqual,
  sha256Hex,
  type RedisKeys,
  type ServerDoc,
} from "@blackbox/shared/server";
import type { RequestHandler, Response } from "express";
import type { Redis } from "ioredis";
import type { Collection } from "mongodb";
import type { IngestMetrics } from "./ingest-metrics.js";

export const KEY_CACHE_SECONDS = 300;
/** "No such key" is cached too, so a flood of bad keys can't reach MongoDB. Shorter, so a new key works soon. */
export const MISSING_KEY_CACHE_SECONDS = 60;
const RATE_WINDOW_SECONDS = 60;
const MISSING = "-";

export interface AuthDeps {
  redis: Redis;
  servers: Collection<ServerDoc>;
  keys: RedisKeys;
  metrics: IngestMetrics;
  /** Requests per minute per API key. */
  rateLimitPerMinute: number;
}

declare module "express-serve-static-core" {
  interface Locals {
    /** Set by apiKeyAuth: the server this request's API key belongs to. */
    serverId?: string;
  }
}

function reject(metrics: IngestMetrics, reason: string): never {
  metrics.authFailures.inc({ reason });
  throw new AppError("unauthorized", "Missing or invalid API key.", 401);
}

function tooMany(res: Response, retryAfterSeconds: number): never {
  res.setHeader("Retry-After", String(retryAfterSeconds > 0 ? retryAfterSeconds : RATE_WINDOW_SECONDS));
  throw new AppError("rate_limited", "Too many requests. Slow down and retry later.", 429);
}

async function serverIdFromMongo(deps: AuthDeps, keyHash: string): Promise<string | null> {
  const server = await deps.servers.findOne({ keyHash }, { projection: { _id: 1, keyHash: 1 } });
  // The query already matched on the hash; the constant-time check is defence in depth
  // against an index or collation ever matching loosely.
  const cacheKey = deps.keys.apiKey(keyHash);
  if (server?.keyHash && hexDigestsEqual(server.keyHash, keyHash)) {
    await deps.redis.set(cacheKey, server._id.toHexString(), "EX", KEY_CACHE_SECONDS);
    return server._id.toHexString();
  }
  await deps.redis.set(cacheKey, MISSING, "EX", MISSING_KEY_CACHE_SECONDS);
  return null;
}

/**
 * Checks X-API-Key and applies the per-key rate limit. The cache lookup and the rate-limit
 * counter go to Redis in one round trip: this runs on every agent request, every 5 s, per server.
 */
export function apiKeyAuth(deps: AuthDeps): RequestHandler {
  return async (req, res, next) => {
    const apiKey = req.headers["x-api-key"];
    if (typeof apiKey !== "string" || !API_KEY_PATTERN.test(apiKey)) reject(deps.metrics, "malformed");
    const keyHash = sha256Hex(apiKey);
    const rateKey = deps.keys.rateLimit("ingest", keyHash);
    const replies = await deps.redis
      .multi()
      .get(deps.keys.apiKey(keyHash))
      .incr(rateKey)
      .expire(rateKey, RATE_WINDOW_SECONDS, "NX")
      .ttl(rateKey)
      .exec();
    const cached = replies?.[0]?.[1] as string | null | undefined;
    const count = Number(replies?.[1]?.[1] ?? 0);
    const ttl = Number(replies?.[3]?.[1] ?? RATE_WINDOW_SECONDS);

    const serverId = cached ? (cached === MISSING ? null : cached) : await serverIdFromMongo(deps, keyHash);
    if (!serverId) reject(deps.metrics, "unknown");
    if (count > deps.rateLimitPerMinute) tooMany(res, ttl);
    res.locals.serverId = serverId;
    next();
  };
}
