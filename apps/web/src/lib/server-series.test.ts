import { describe, expect, it } from "vitest";
import { recentMemory } from "./server-series";

const bucket = (t: string, avg: number) => {
  const stat = { avg, max: avg };
  return {
    t,
    cpu: stat,
    memUsedPct: stat,
    swapUsedPct: stat,
    diskUsedPct: stat,
    load1: stat,
    netInKb: stat,
    netOutKb: stat,
  };
};
const point = (t: string, mem: number) => ({
  t,
  cpu: 1,
  memUsedPct: mem,
  swapUsedPct: 0,
  diskUsedPct: 1,
  load1: 0,
  netInKb: 0,
  netOutKb: 0,
});

describe("recentMemory", () => {
  const now = Date.parse("2026-01-01T00:10:00Z");
  it("keeps only the last 10 minutes and hands over to live points without repeats", () => {
    const seed = [
      bucket("2025-12-31T23:50:00Z", 10), // too old
      bucket("2026-01-01T00:02:00Z", 20),
      bucket("2026-01-01T00:08:00Z", 30), // overlaps with live, dropped
    ];
    const live = [point("2026-01-01T00:07:00Z", 31), point("2026-01-01T00:07:05Z", 32)];
    expect(recentMemory(seed, live, now)).toEqual([20, 31, 32]);
  });
  it("works with no data at all", () => {
    expect(recentMemory(undefined, [], now)).toEqual([]);
  });
});
