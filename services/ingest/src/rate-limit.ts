import { AppError } from "@blackbox/shared";
import { hitRateLimit } from "@blackbox/shared/server";
import type { Request, RequestHandler, Response } from "express";
import type { Redis } from "ioredis";

export interface RateLimitOptions {
  redis: Redis;
  limit: number;
  windowSeconds: number;
  /** The Redis key for this request, e.g. per API key or per IP. */
  keyFor: (req: Request, res: Response) => string;
}

export function rateLimit(options: RateLimitOptions): RequestHandler {
  return async (req, res, next) => {
    const result = await hitRateLimit(
      options.redis,
      options.keyFor(req, res),
      options.limit,
      options.windowSeconds,
    );
    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSeconds));
      throw new AppError("rate_limited", "Too many requests. Slow down and retry later.", 429);
    }
    next();
  };
}
