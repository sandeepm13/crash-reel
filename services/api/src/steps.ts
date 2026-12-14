import { v1 } from "@blackbox/shared";

/** Bucket sizes in seconds. All divide a day evenly, so buckets line up with clock times. */
const STEP_LADDER = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21_600, 86_400];

/**
 * The smallest bucket size (at least `requested`) that keeps the range to 600 points or fewer.
 * A range of N buckets can touch N+1 of them at the edges, hence the 599.
 */
export function pickStep(rangeMs: number, requested?: number): number {
  const needed = Math.ceil(rangeMs / 1000 / (v1.MAX_METRIC_POINTS - 1));
  const wanted = Math.max(needed, requested ?? 0, 5);
  return STEP_LADDER.find((step) => step >= wanted) ?? wanted;
}
