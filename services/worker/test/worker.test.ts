import type { v1 } from "@blackbox/shared";
import { COLLECTIONS, type IncidentDoc, type LogDoc, type ServerDoc } from "@blackbox/shared/server";
import { readFixture } from "@blackbox/shared/testing";
import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupDatabase } from "../src/db/setup.js";
import { processBatch, processDiscovery, processOfflineCheck } from "../src/jobs/batches.js";
import { applyBreaches } from "../src/incidents/manager.js";
import { pickLiveLines } from "../src/live/publisher.js";
import { batchAt, createWorld, errorLines, insertServer, jobId, type TestWorld } from "./helpers.js";

let world: TestWorld;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(async () => world.close());

const count = (name: string, filter: object = {}) => world.ctx.db.collection(name).countDocuments(filter);
const incidents = () => world.ctx.db.collection<IncidentDoc>(COLLECTIONS.incidents);

/** Feeds one batch per 5 s from `from` to `to` seconds, with these metric values. */
async function feed(serverId: string, from: number, to: number, values: Partial<v1.MetricPoint>) {
  for (let s = from; s <= to; s += 5)
    await processBatch(world.ctx, jobId(serverId, s), batchAt(serverId, s, values));
}

describe("db:setup", () => {
  it("is safe to run again and creates time-series collections with 7-day retention", async () => {
    await setupDatabase(world.ctx.db);
    const [metrics] = await world.ctx.db.listCollections({ name: COLLECTIONS.metrics }).toArray();
    expect(metrics?.type).toBe("timeseries");
    expect(
      (metrics as unknown as { options: { expireAfterSeconds: number } }).options.expireAfterSeconds,
    ).toBe(604_800);
    const logIndexes = await world.ctx.db.collection(COLLECTIONS.logs).indexes();
    expect(logIndexes.map((i) => i.name)).toEqual(
      expect.arrayContaining(["ttl_t", "text_line", "serverId_1_source_1_t_-1"]),
    );
  });
});

describe("batches", () => {
  it("stores metrics, processes and logs, marks the server online and publishes live events", async () => {
    const serverId = await insertServer(world, "pending");
    const batch = {
      ...(readFixture("batch.json") as v1.Batch),
      serverId,
      receivedAt: new Date().toISOString(),
    };
    expect(await processBatch(world.ctx, `batch-${serverId}-1`, batch)).toBe("saved");

    const sid = new ObjectId(serverId);
    expect(await count(COLLECTIONS.metrics, { "meta.serverId": sid })).toBe(2);
    expect(await count(COLLECTIONS.processes, { "meta.serverId": sid })).toBe(1);
    const logs = await world.ctx.db
      .collection<LogDoc>(COLLECTIONS.logs)
      .find({ serverId: sid })
      .sort({ t: 1 })
      .toArray();
    expect(logs.map((l) => [l.level, l.sev])).toEqual([
      ["info", 1],
      ["warn", 2],
      ["error", 3],
    ]);
    const server = await world.ctx.db.collection<ServerDoc>(COLLECTIONS.servers).findOne({ _id: sid });
    expect(server?.status).toBe("online");

    const mine = world.events.filter((e) => e.serverId === serverId);
    expect(mine.map((e) => e.type)).toEqual(["status", "metrics", "log"]);
    expect(mine[1]).toMatchObject({ type: "metrics", point: { t: "2026-03-01T14:00:05.000Z" } }); // the newest point
  });

  it("is idempotent when a job is retried", async () => {
    const serverId = await insertServer(world, "online");
    const batch = {
      ...(readFixture("batch.json") as v1.Batch),
      serverId,
      receivedAt: new Date().toISOString(),
    };
    const id = `batch-${serverId}-retry`;
    await processBatch(world.ctx, id, batch);
    expect(await processBatch(world.ctx, id, batch)).toBe("duplicate");

    // Even if the "done" marker was lost (crash after writing), log lines are not duplicated.
    await world.ctx.db.collection(COLLECTIONS.processedJobs).deleteOne({ _id: id as never });
    await processBatch(world.ctx, id, batch);
    expect(await count(COLLECTIONS.logs, { serverId: new ObjectId(serverId) })).toBe(3);
  });
});

describe("threshold incidents", () => {
  it("opens one memory incident after 60 s above 90%, keeps it single, then auto-resolves", async () => {
    const serverId = await insertServer(world, "online");
    await feed(serverId, 0, 50, { memUsedPct: 95 });
    expect(await count(COLLECTIONS.incidents, { serverId: new ObjectId(serverId) })).toBe(0); // only 50 s so far
    await feed(serverId, 55, 120, { memUsedPct: 96 });

    const open = await incidents()
      .find({ serverId: new ObjectId(serverId) })
      .toArray();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      kind: "threshold",
      rule: "memory_high",
      status: "open",
      severity: "warning",
    });
    expect(open[0]!.startedAt.toISOString()).toBe("2026-03-01T14:00:55.000Z");
    expect(open[0]!.window.from.toISOString()).toBe("2026-03-01T13:50:55.000Z"); // 10 minutes before
    const opened = world.events.filter((e) => e.serverId === serverId && e.type === "incident:new");
    expect(opened).toHaveLength(1);

    await feed(serverId, 125, 700, { memUsedPct: 40 }); // back to normal for ~9.6 minutes
    expect((await incidents().findOne({ serverId: new ObjectId(serverId) }))?.status).toBe("open");
    await feed(serverId, 705, 730, { memUsedPct: 40 }); // now over 10 minutes quiet
    const resolved = await incidents().findOne({ serverId: new ObjectId(serverId) });
    expect(resolved?.status).toBe("resolved");
    expect(resolved?.resolvedAt?.toISOString()).toBe("2026-03-01T14:12:00.000Z");
  });

  it("a dip below 90% restarts the 60 s clock", async () => {
    const serverId = await insertServer(world, "online");
    await feed(serverId, 0, 40, { memUsedPct: 95 });
    await feed(serverId, 45, 45, { memUsedPct: 85 });
    await feed(serverId, 50, 100, { memUsedPct: 95 });
    expect(await count(COLLECTIONS.incidents, { serverId: new ObjectId(serverId) })).toBe(0);
  });

  it("opens a critical incident when the disk passes 95%", async () => {
    const serverId = await insertServer(world, "online");
    await feed(serverId, 0, 0, { diskUsedPct: 97.4 });
    const incident = await incidents().findOne({ serverId: new ObjectId(serverId) });
    expect(incident).toMatchObject({
      rule: "disk_full",
      severity: "critical",
      title: "Disk almost full (97% used)",
    });
  });

  it("opens an error-storm incident for more than 50 errors in 60 s from one source", async () => {
    const serverId = await insertServer(world, "online");
    const run = (s: number, n: number) =>
      processBatch(world.ctx, jobId(serverId, s), batchAt(serverId, s, {}, errorLines(s, n)));
    await run(0, 30);
    await run(5, 20);
    expect(await count(COLLECTIONS.incidents, { serverId: new ObjectId(serverId) })).toBe(0); // 50 is not more than 50
    await run(10, 5);
    const incident = await incidents().findOne({ serverId: new ObjectId(serverId) });
    expect(incident).toMatchObject({
      rule: "error_storm",
      trigger: { value: 55, source: "crashlab.service" },
    });
  });

  it("opens a CPU incident only after 5 minutes above 95%", async () => {
    const serverId = await insertServer(world, "online");
    await feed(serverId, 0, 240, { cpu: 99 });
    expect(await count(COLLECTIONS.incidents, { serverId: new ObjectId(serverId) })).toBe(0);
    await feed(serverId, 245, 300, { cpu: 99 });
    expect((await incidents().findOne({ serverId: new ObjectId(serverId) }))?.rule).toBe("cpu_high");
  });

  it("never opens two incidents for the same rule, even when two workers race", async () => {
    const serverId = await insertServer(world, "online");
    const breach = { rule: "disk_full" as const, title: "Disk", severity: "critical" as const, value: 99 };
    const at = new Date();
    await Promise.all(
      [1, 2, 3].map(() => applyBreaches(world.ctx.db, world.ctx.live, serverId, [breach], at)),
    );
    expect(await count(COLLECTIONS.incidents, { serverId: new ObjectId(serverId), status: "open" })).toBe(1);
  });
});

describe("presence", () => {
  it("marks quiet servers offline and back online when data returns", async () => {
    const serverId = await insertServer(world, "online");
    const sid = new ObjectId(serverId);
    const servers = world.ctx.db.collection<ServerDoc>(COLLECTIONS.servers);
    await servers.updateOne({ _id: sid }, { $set: { lastSeenAt: new Date(Date.now() - 120_000) } });

    await processOfflineCheck(world.ctx);
    expect((await servers.findOne({ _id: sid }))?.status).toBe("offline");
    expect(
      world.events.filter((e) => e.serverId === serverId).map((e) => e.type === "status" && e.status),
    ).toEqual(["offline"]);

    const batch = { ...batchAt(serverId, 0), receivedAt: new Date().toISOString() };
    await processBatch(world.ctx, jobId(serverId, 0), batch);
    expect((await servers.findOne({ _id: sid }))?.status).toBe("online");
    expect(
      world.events.some((e) => e.serverId === serverId && e.type === "status" && e.status === "online"),
    ).toBe(true);
  });
});

describe("discovery", () => {
  it("keeps the latest inventory and ignores an older one that arrives late", async () => {
    const serverId = await insertServer(world, "online");
    const discovery = {
      ...(readFixture("discovery.json") as v1.Discovery),
      serverId,
      receivedAt: new Date().toISOString(),
    };
    await processDiscovery(world.ctx, discovery);
    await processDiscovery(world.ctx, { ...discovery, sentAt: "2026-01-01T00:00:00.000Z", services: [] });
    const server = await world.ctx.db
      .collection<ServerDoc>(COLLECTIONS.servers)
      .findOne({ _id: new ObjectId(serverId) });
    expect(server?.discovered?.services).toHaveLength(3);
  });
});

describe("live log lines", () => {
  it("sends at most 50, errors first, then the newest", () => {
    const t = "2026-03-01T14:00:00.000Z";
    const info = Array.from({ length: 100 }, (_, i) => ({
      t,
      source: "s",
      level: "info" as const,
      line: `info ${i}`,
    }));
    const errors = Array.from({ length: 5 }, (_, i) => ({
      t,
      source: "s",
      level: "error" as const,
      line: `err ${i}`,
    }));
    const picked = pickLiveLines([...info.slice(0, 50), ...errors, ...info.slice(50)]);
    expect(picked).toHaveLength(50);
    expect(picked.slice(0, 5).every((l) => l.level === "error")).toBe(true);
    expect(picked.at(-1)?.line).toBe("info 99");
  });
});
