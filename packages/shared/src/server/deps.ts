import { Redis } from "ioredis";
import { MongoClient, type Db } from "mongodb";
import type { Logger } from "./logger.js";

export interface MongoHandle {
  client: MongoClient;
  db: Db;
  ping: () => Promise<void>;
  close: () => Promise<void>;
}

/** Connects lazily-but-eagerly: startup continues if MongoDB is down; /readyz reports it. */
export function createMongo(uri: string, logger: Logger): MongoHandle {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5_000, appName: "blackbox" });
  client.connect().catch((err: unknown) => logger.warn({ err }, "mongodb not reachable yet"));
  const db = client.db();
  return {
    client,
    db,
    ping: async () => {
      await db.command({ ping: 1 });
    },
    close: () => client.close(),
  };
}

export interface RedisHandle {
  redis: Redis;
  ping: () => Promise<void>;
  close: () => Promise<void>;
}

/**
 * maxRetriesPerRequest null is what BullMQ requires, and it means commands wait for a
 * reconnect instead of failing, which suits a short Redis blip.
 */
export function createRedis(url: string, logger: Logger, name = "main"): RedisHandle {
  const redis = new Redis(url, { maxRetriesPerRequest: null, connectionName: `blackbox-${name}` });
  let lastError = "";
  redis.on("error", (err: Error) => {
    // ioredis retries forever; log each distinct error once rather than every attempt.
    if (err.message !== lastError) logger.warn({ err: err.message, conn: name }, "redis error");
    lastError = err.message;
  });
  redis.on("ready", () => (lastError = ""));
  return {
    redis,
    ping: async () => {
      if (redis.status !== "ready") throw new Error(`redis ${redis.status}`);
      await redis.ping();
    },
    close: async () => {
      await redis.quit().catch(() => redis.disconnect());
    },
  };
}
