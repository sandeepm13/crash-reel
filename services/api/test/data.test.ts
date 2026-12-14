import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApi, type TestApi } from "./helpers.js";

let api: TestApi;
let cookie: string;
let serverId: ObjectId;
const base = new Date("2026-03-01T10:00:00Z").getTime();

beforeAll(async () => {
  api = await startTestApi();
  const me = await api.signup();
  cookie = me.cookie;
  serverId = (await api.createServerDoc(me.userId))._id;
});
afterAll(async () => api.close());

const iso = (ms: number) => new Date(ms).toISOString();

describe("metrics", () => {
  beforeAll(async () => {
    // 10 minutes of 5-second points: cpu climbs 0..119.
    await api.stores.metrics.insertMany(
      Array.from({ length: 120 }, (_, i) => ({
        t: new Date(base + i * 5000),
        meta: { serverId },
        cpu: i,
        memUsedPct: 50,
        swapUsedPct: 0,
        diskUsedPct: 40,
        load1: 1,
        netInKb: 10,
        netOutKb: 5,
      })),
    );
  });

  it("returns 5-second points for a short range", async () => {
    const res = await api
      .as(cookie)
      .get(`/api/servers/${serverId.toHexString()}/metrics?from=${iso(base)}&to=${iso(base + 600_000)}`);
    expect(res.status).toBe(200);
    expect(res.body.stepSeconds).toBe(5);
    expect(res.body.points).toHaveLength(120);
    expect(res.body.points[0]).toMatchObject({ t: iso(base), cpu: { avg: 0, max: 0 } });
  });

  it("bins with avg and max per bucket when asked for a coarser step", async () => {
    const res = await api
      .as(cookie)
      .get(
        `/api/servers/${serverId.toHexString()}/metrics?from=${iso(base)}&to=${iso(base + 600_000)}&step=60`,
      );
    expect(res.body.stepSeconds).toBe(60);
    expect(res.body.points).toHaveLength(10);
    // First minute holds cpu 0..11: average 5.5, max 11.
    expect(res.body.points[0].cpu).toEqual({ avg: 5.5, max: 11 });
    expect(res.body.points[0].memUsedPct).toEqual({ avg: 50, max: 50 });
    expect(res.body.points[9].cpu.max).toBe(119);
  });

  it("never returns more than 600 points, whatever the range", async () => {
    const res = await api
      .as(cookie)
      .get(
        `/api/servers/${serverId.toHexString()}/metrics?from=${iso(base - 6 * 86_400_000)}&to=${iso(base + 600_000)}`,
      );
    expect(res.status).toBe(200);
    expect(res.body.stepSeconds).toBeGreaterThanOrEqual(900);
    expect(res.body.points.length).toBeLessThanOrEqual(600);
    expect(res.body.points.length).toBeGreaterThan(0);
  });

  it("rejects a backwards range, a range over 7 days and bad steps", async () => {
    const url = `/api/servers/${serverId.toHexString()}/metrics`;
    expect((await api.as(cookie).get(`${url}?from=${iso(base + 1000)}&to=${iso(base)}`)).status).toBe(400);
    expect(
      (await api.as(cookie).get(`${url}?from=${iso(base - 8 * 86_400_000)}&to=${iso(base)}`)).status,
    ).toBe(400);
    expect((await api.as(cookie).get(`${url}?step=1`)).status).toBe(400);
    expect((await api.as(cookie).get(`${url}?from=yesterday`)).status).toBe(400);
  });
});

describe("logs", () => {
  const levels = ["debug", "info", "warn", "error", "fatal"] as const;
  const sev = { debug: 0, info: 1, warn: 2, error: 3, fatal: 4 } as const;
  const logsUrl = () => `/api/servers/${serverId.toHexString()}/logs`;
  const range = `from=${iso(base - 3_600_000)}&to=${iso(base + 3_600_000)}`;

  beforeAll(async () => {
    await api.stores.logs.insertMany(
      Array.from({ length: 50 }, (_, i) => {
        const level = levels[i % 5] as (typeof levels)[number];
        return {
          _id: new ObjectId(),
          t: new Date(base + Math.floor(i / 2) * 1000), // pairs share a timestamp: cursor must cope
          serverId,
          source: i % 2 === 0 ? "nginx" : "app.service",
          level,
          sev: sev[level],
          line: `line ${i} ${level} ${i === 7 ? "ECONNREFUSED 127.0.0.1:5432 (db)" : ""}`.trim(),
        };
      }),
    );
  });

  it("returns newest first", async () => {
    const res = await api.as(cookie).get(`${logsUrl()}?${range}&limit=5`);
    expect(res.status).toBe(200);
    const times = res.body.lines.map((l: { t: string }) => l.t);
    expect(times).toEqual([...times].sort().reverse());
    expect(res.body.lines[0].line).toContain("line 49");
  });

  it("level means this level and above", async () => {
    const res = await api.as(cookie).get(`${logsUrl()}?${range}&level=error&limit=200`);
    expect(res.body.lines).toHaveLength(20);
    expect(new Set(res.body.lines.map((l: { level: string }) => l.level))).toEqual(
      new Set(["error", "fatal"]),
    );
    const warn = await api.as(cookie).get(`${logsUrl()}?${range}&level=warn&limit=200`);
    expect(warn.body.lines).toHaveLength(30);
  });

  it("filters by source and by text, treating regex characters literally", async () => {
    const source = await api.as(cookie).get(`${logsUrl()}?${range}&source=nginx&limit=200`);
    expect(source.body.lines).toHaveLength(25);
    const text = await api
      .as(cookie)
      .get(`${logsUrl()}?${range}&q=${encodeURIComponent("econnrefused 127.0.0.1:5432 (db)")}`);
    expect(text.body.lines).toHaveLength(1);
    const dot = await api.as(cookie).get(`${logsUrl()}?${range}&q=${encodeURIComponent("127x0x0x1")}`);
    expect(dot.body.lines).toHaveLength(0);
  });

  it("filters by time range", async () => {
    const res = await api.as(cookie).get(`${logsUrl()}?from=${iso(base)}&to=${iso(base + 5000)}&limit=200`);
    // Timestamps base+0..base+4s hold lines 0..9.
    expect(res.body.lines).toHaveLength(10);
  });

  it("pages with a cursor without repeating or skipping lines, even with equal timestamps", async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await api
        .as(cookie)
        .get(`${logsUrl()}?${range}&limit=7${cursor ? `&cursor=${cursor}` : ""}`);
      expect(res.status).toBe(200);
      seen.push(...res.body.lines.map((l: { id: string }) => l.id));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(50);
    expect(new Set(seen).size).toBe(50);
  });

  it("caps limit at 200 and rejects a bad cursor", async () => {
    expect((await api.as(cookie).get(`${logsUrl()}?limit=201`)).status).toBe(400);
    expect((await api.as(cookie).get(`${logsUrl()}?cursor=garbage`)).status).toBe(400);
    expect((await api.as(cookie).get(`${logsUrl()}?level=loud`)).status).toBe(400);
  });

  it("lists log sources for the filter dropdown", async () => {
    const res = await api.as(cookie).get(`/api/servers/${serverId.toHexString()}/log-sources`);
    expect(res.body.sources).toEqual(["app.service", "nginx"]);
  });
});
