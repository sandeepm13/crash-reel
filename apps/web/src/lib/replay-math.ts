import type { v1 } from "@blackbox/shared";

/** Index of the last item whose time is at or before `t` (items sorted ascending), or -1. */
export function lastIndexAtOrBefore(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Reads ?t= as an ISO time, epoch seconds or epoch milliseconds, and keeps it inside the replay. */
export function parseStartTime(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  let ms = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (!Number.isFinite(ms)) return fallback;
  if (/^\d+(\.\d+)?$/.test(raw) && ms < 1e11) ms *= 1000;
  return Math.min(max, Math.max(min, ms));
}

export const LOG_BIN_MS = 5000;

export interface LogBin {
  total: number;
  errors: number;
}

/** Counts log lines per 5-second bin across [from, to]. */
export function binLogs(
  logs: readonly { t: number; level: v1.LogLevel }[],
  from: number,
  to: number,
): LogBin[] {
  const count = Math.max(1, Math.ceil((to - from) / LOG_BIN_MS));
  const bins: LogBin[] = Array.from({ length: count }, () => ({ total: 0, errors: 0 }));
  for (const line of logs) {
    const i = Math.floor((line.t - from) / LOG_BIN_MS);
    const bin = bins[i];
    if (!bin) continue;
    bin.total += 1;
    if (line.level === "error" || line.level === "fatal") bin.errors += 1;
  }
  return bins;
}

/** Spoken value for the scrubber, e.g. "14:02:05, memory 87%". */
export function scrubberText(time: string, memoryPct: number | undefined): string {
  return memoryPct === undefined ? time : `${time}, memory ${Math.round(memoryPct)}%`;
}

/** The first error line within `windowMs` after the crash, which is the log line to highlight. */
export function findCrashLine(
  logs: readonly { t: number; level: v1.LogLevel }[],
  crashMs: number,
  windowMs = 15_000,
): number {
  const start = lastIndexAtOrBefore(
    logs.map((l) => l.t),
    crashMs - windowMs,
  );
  for (let i = start + 1; i < logs.length; i++) {
    const line = logs[i]!;
    if (line.t > crashMs + windowMs) break;
    if (line.level === "error" || line.level === "fatal") return i;
  }
  return -1;
}
