import type { v1 } from "@blackbox/shared";
import type { RedisKeys } from "@blackbox/shared/server";
import type { Redis } from "ioredis";
import { errorsInLastMinute, readWindow, recordErrors, recordPoints, type Point } from "./windows.js";

export type ThresholdRuleId = "memory_high" | "disk_full" | "error_storm" | "cpu_high";

export interface Breach {
  rule: ThresholdRuleId;
  title: string;
  severity: v1.Severity;
  value: number;
  source?: string;
}

export const THRESHOLDS = {
  memoryPct: 90,
  memorySeconds: 60,
  diskPct: 95,
  errorLines: 50,
  cpuPct: 95,
  cpuSeconds: 300,
} as const;

/** One sample interval of slack, so "for 60 s" is met by points spanning 55 s or more. */
const SPAN_SLACK_MS = 5_000;

/** True when every point in the last `seconds` is above `limit` and the points cover that span. */
export function sustainedAbove(points: Point[], limit: number, seconds: number, nowMs: number): boolean {
  const recent = points.filter((p) => p.t > nowMs - seconds * 1000 - SPAN_SLACK_MS && p.t <= nowMs);
  if (recent.length < 2) return false;
  const span = nowMs - Math.min(...recent.map((p) => p.t));
  return span >= seconds * 1000 - SPAN_SLACK_MS && recent.every((p) => p.value > limit);
}

export interface ThresholdDeps {
  redis: Redis;
  keys: RedisKeys;
}

/**
 * Feeds one batch into the rolling windows and returns every rule currently breached, judged at
 * the batch's newest data time (not the wall clock, so late batches are judged fairly).
 */
export async function evaluateBatch(
  deps: ThresholdDeps,
  batch: v1.Batch,
): Promise<{ breaches: Breach[]; atMs: number | null }> {
  const { redis, keys } = deps;
  const times = [...batch.metrics.map((m) => Date.parse(m.t)), ...batch.logs.map((l) => Date.parse(l.t))];
  if (times.length === 0) return { breaches: [], atMs: null };
  const atMs = Math.max(...times);
  await recordPoints(redis, keys, batch.serverId, batch.metrics, ["memUsedPct", "cpu"]);
  await recordErrors(redis, keys, batch.serverId, batch.logs);

  const breaches: Breach[] = [];
  const memory = await readWindow(redis, keys, batch.serverId, "memUsedPct", atMs - 2 * 60_000, atMs);
  if (sustainedAbove(memory, THRESHOLDS.memoryPct, THRESHOLDS.memorySeconds, atMs)) {
    breaches.push({
      rule: "memory_high",
      title: `Memory above ${THRESHOLDS.memoryPct}% for over a minute`,
      severity: "warning",
      value: memory.at(-1)?.value ?? 0,
    });
  }
  const cpu = await readWindow(redis, keys, batch.serverId, "cpu", atMs - 6 * 60_000, atMs);
  if (sustainedAbove(cpu, THRESHOLDS.cpuPct, THRESHOLDS.cpuSeconds, atMs)) {
    breaches.push({
      rule: "cpu_high",
      title: `CPU above ${THRESHOLDS.cpuPct}% for 5 minutes`,
      severity: "warning",
      value: cpu.at(-1)?.value ?? 0,
    });
  }
  const latestDisk = batch.metrics.reduce<v1.MetricPoint | undefined>(
    (latest, m) => (!latest || m.t > latest.t ? m : latest),
    undefined,
  );
  if (latestDisk && latestDisk.diskUsedPct > THRESHOLDS.diskPct) {
    breaches.push({
      rule: "disk_full",
      title: `Disk almost full (${Math.round(latestDisk.diskUsedPct)}% used)`,
      severity: "critical",
      value: latestDisk.diskUsedPct,
    });
  }
  const errorSources = new Set(
    batch.logs.filter((l) => l.level === "error" || l.level === "fatal").map((l) => l.source),
  );
  for (const source of errorSources) {
    const count = await errorsInLastMinute(redis, keys, batch.serverId, source, atMs);
    if (count > THRESHOLDS.errorLines) {
      breaches.push({
        rule: "error_storm",
        title: `Error storm: ${count} errors in a minute from ${source}`,
        severity: "warning",
        value: count,
        source,
      });
      break; // one open error_storm incident per server; the loudest source found first is enough
    }
  }
  return { breaches, atMs };
}
