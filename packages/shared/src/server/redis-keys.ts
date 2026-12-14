/**
 * Every Redis key Blackbox writes, in one place, under one prefix. Tests use a random prefix so
 * test files can share one Redis without seeing each other's data.
 */
export const DEFAULT_REDIS_PREFIX = "bb";

export function redisKeys(prefix: string = DEFAULT_REDIS_PREFIX) {
  return {
    /** BullMQ's own key prefix. */
    bullPrefix: `${prefix}:bull`,
    /** Cached API key lookup: value is the server id, or "-" for "no such key". */
    apiKey: (keyHash: string) => `${prefix}:apikey:${keyHash}`,
    rateLimit: (scope: string, id: string) => `${prefix}:rl:${scope}:${id}`,
    /** Worker rolling windows for threshold rules. */
    window: (metric: string, serverId: string) => `${prefix}:win:${metric}:${serverId}`,
  };
}
export type RedisKeys = ReturnType<typeof redisKeys>;
