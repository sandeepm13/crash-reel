import type { v1 } from "@blackbox/shared";
import type { RedisKeys } from "@blackbox/shared/server";
import type { Redis } from "ioredis";

/** Longest window any rule needs (CPU: 5 minutes), plus slack. */
const KEEP_SECONDS = 6 * 60;
const ERROR_BUCKET_SECONDS = 10;

export interface Point {
  t: number; // epoch ms
  value: number;
}

const key = (keys: RedisKeys, serverId: string, metric: string) => keys.window(metric, serverId);

/**
 * Short rolling windows of recent values per server, in Redis so any worker replica sees the
 * same history. Members are "<t>:<value>" with score t, so a retried batch adds nothing new.
 */
export async function recordPoints(
  redis: Redis,
  keys: RedisKeys,
  serverId: string,
  points: v1.MetricPoint[],
  metrics: Array<"memUsedPct" | "cpu">,
): Promise<void> {
  if (points.length === 0) return;
  const newest = Math.max(...points.map((p) => Date.parse(p.t)));
  const tx = redis.multi();
  for (const metric of metrics) {
    const k = key(keys, serverId, metric);
    for (const p of points) tx.zadd(k, Date.parse(p.t), `${Date.parse(p.t)}:${p[metric]}`);
    tx.zremrangebyscore(k, "-inf", newest - KEEP_SECONDS * 1000);
    tx.expire(k, KEEP_SECONDS);
  }
  await tx.exec();
}

export async function readWindow(
  redis: Redis,
  keys: RedisKeys,
  serverId: string,
  metric: "memUsedPct" | "cpu",
  fromMs: number,
  toMs: number,
): Promise<Point[]> {
  const members = await redis.zrangebyscore(key(keys, serverId, metric), fromMs, toMs);
  return members.map((m) => {
    const [t, value] = m.split(":");
    return { t: Number(t), value: Number(value) };
  });
}

/** Counts error-level lines per source in 10-second buckets (cheap even during a log storm). */
export async function recordErrors(
  redis: Redis,
  keys: RedisKeys,
  serverId: string,
  lines: v1.LogLine[],
): Promise<void> {
  const counts = new Map<string, number>();
  for (const line of lines) {
    if (line.level !== "error" && line.level !== "fatal") continue;
    const bucket = Math.floor(Date.parse(line.t) / 1000 / ERROR_BUCKET_SECONDS);
    const k = `${key(keys, serverId, "errors")}:${line.source}:${bucket}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  if (counts.size === 0) return;
  const tx = redis.multi();
  for (const [k, n] of counts) tx.incrby(k, n).expire(k, 120);
  await tx.exec();
}

/** Error lines from `source` in the 60 s ending at `atMs` (six 10 s buckets). */
export async function errorsInLastMinute(
  redis: Redis,
  keys: RedisKeys,
  serverId: string,
  source: string,
  atMs: number,
): Promise<number> {
  const last = Math.floor(atMs / 1000 / ERROR_BUCKET_SECONDS);
  const bucketKeys = Array.from(
    { length: 6 },
    (_, i) => `${key(keys, serverId, "errors")}:${source}:${last - i}`,
  );
  const values = await redis.mget(...bucketKeys);
  return values.reduce((sum, v) => sum + Number(v ?? 0), 0);
}
