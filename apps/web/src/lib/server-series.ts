import type { v1 } from "@blackbox/shared";

const TEN_MIN_MS = 10 * 60_000;

/** The last 10 minutes of memory %, seeded from the metrics query and continued by live points. */
export function recentMemory(
  seed: readonly v1.MetricBucket[] | undefined,
  live: readonly v1.MetricPoint[],
  now: number = Date.now(),
): number[] {
  const cutoff = now - TEN_MIN_MS;
  const firstLive = live[0] ? Date.parse(live[0].t) : Infinity;
  const old = (seed ?? [])
    .filter((b) => Date.parse(b.t) >= cutoff && Date.parse(b.t) < firstLive)
    .map((b) => b.memUsedPct.avg);
  return [...old, ...live.filter((p) => Date.parse(p.t) >= cutoff).map((p) => p.memUsedPct)];
}

export interface ChartData {
  times: number[];
  cpu: number[];
  mem: number[];
  swap: number[];
  disk: number[];
  load: number[];
  netIn: number[];
  netOut: number[];
}

/** Metric buckets plus any live points newer than the last bucket, as parallel arrays for the charts. */
export function toChartData(
  buckets: readonly v1.MetricBucket[] | undefined,
  live: readonly v1.MetricPoint[],
): ChartData {
  const out: ChartData = { times: [], cpu: [], mem: [], swap: [], disk: [], load: [], netIn: [], netOut: [] };
  for (const b of buckets ?? []) {
    out.times.push(Math.floor(Date.parse(b.t) / 1000));
    out.cpu.push(b.cpu.avg);
    out.mem.push(b.memUsedPct.avg);
    out.swap.push(b.swapUsedPct.avg);
    out.disk.push(b.diskUsedPct.avg);
    out.load.push(b.load1.avg);
    out.netIn.push(b.netInKb.avg);
    out.netOut.push(b.netOutKb.avg);
  }
  const last = out.times.at(-1) ?? 0;
  for (const p of live) {
    const t = Math.floor(Date.parse(p.t) / 1000);
    if (t <= last) continue;
    out.times.push(t);
    out.cpu.push(p.cpu);
    out.mem.push(p.memUsedPct);
    out.swap.push(p.swapUsedPct);
    out.disk.push(p.diskUsedPct);
    out.load.push(p.load1);
    out.netIn.push(p.netInKb);
    out.netOut.push(p.netOutKb);
  }
  return out;
}
