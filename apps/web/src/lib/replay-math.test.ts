import { describe, expect, it } from "vitest";
import { binLogs, findCrashLine, lastIndexAtOrBefore, parseStartTime, scrubberText } from "./replay-math";

describe("lastIndexAtOrBefore", () => {
  const times = [10, 20, 30];
  it.each([
    [5, -1],
    [10, 0],
    [25, 1],
    [30, 2],
    [99, 2],
  ])("t=%i gives %i", (t, expected) => expect(lastIndexAtOrBefore(times, t)).toBe(expected));
  it("handles an empty list", () => expect(lastIndexAtOrBefore([], 1)).toBe(-1));
});

describe("parseStartTime", () => {
  const min = Date.parse("2026-01-01T00:00:00Z");
  const max = Date.parse("2026-01-01T00:10:00Z");
  const fallback = min + 1000;
  it("uses the fallback when missing or invalid", () => {
    expect(parseStartTime(null, fallback, min, max)).toBe(fallback);
    expect(parseStartTime("nope", fallback, min, max)).toBe(fallback);
  });
  it("reads ISO, seconds and milliseconds", () => {
    const t = Date.parse("2026-01-01T00:05:00Z");
    expect(parseStartTime("2026-01-01T00:05:00Z", fallback, min, max)).toBe(t);
    expect(parseStartTime(String(t / 1000), fallback, min, max)).toBe(t);
    expect(parseStartTime(String(t), fallback, min, max)).toBe(t);
  });
  it("clamps into the window", () => {
    expect(parseStartTime("2030-01-01T00:00:00Z", fallback, min, max)).toBe(max);
    expect(parseStartTime("2020-01-01T00:00:00Z", fallback, min, max)).toBe(min);
  });
});

describe("binLogs", () => {
  it("counts per 5 s and flags errors", () => {
    const bins = binLogs(
      [
        { t: 0, level: "info" },
        { t: 4999, level: "error" },
        { t: 5000, level: "fatal" },
        { t: 99_999, level: "info" },
      ],
      0,
      10_000,
    );
    expect(bins).toEqual([
      { total: 2, errors: 1 },
      { total: 1, errors: 1 },
    ]);
  });
});

describe("scrubberText", () => {
  it("includes memory when known", () => {
    expect(scrubberText("14:02:05", 86.6)).toBe("14:02:05, memory 87%");
    expect(scrubberText("14:02:05", undefined)).toBe("14:02:05");
  });
});

describe("findCrashLine", () => {
  const logs = [
    { t: 1000, level: "error" as const },
    { t: 100_000, level: "info" as const },
    { t: 101_000, level: "error" as const },
  ];
  it("finds the first error near the crash, ignoring earlier ones", () => {
    expect(findCrashLine(logs, 100_500)).toBe(2);
  });
  it("returns -1 when nothing is near", () => {
    expect(findCrashLine(logs, 50_000)).toBe(-1);
  });
});
