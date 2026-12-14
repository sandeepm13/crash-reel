import { describe, expect, it } from "vitest";
import { pickStep } from "./steps.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("pickStep", () => {
  it("uses 5 seconds when the range is short enough", () => {
    expect(pickStep(10 * MIN)).toBe(5);
    expect(pickStep(49 * MIN)).toBe(5);
  });

  it("widens the bucket so no range exceeds 600 points", () => {
    for (const range of [HOUR, 6 * HOUR, DAY, 3 * DAY, 7 * DAY]) {
      const step = pickStep(range);
      expect(Math.floor(range / 1000 / step) + 1).toBeLessThanOrEqual(600);
    }
    expect(pickStep(HOUR)).toBe(10);
    expect(pickStep(7 * DAY)).toBe(1800);
  });

  it("honours a larger requested step, never a smaller one than needed", () => {
    expect(pickStep(10 * MIN, 60)).toBe(60);
    expect(pickStep(7 * DAY, 5)).toBe(1800);
    expect(pickStep(10 * MIN, 61)).toBe(120);
  });
});
