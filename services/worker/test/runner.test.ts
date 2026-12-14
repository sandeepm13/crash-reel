import type { v1 } from "@blackbox/shared";
import { JOB_NAMES } from "@blackbox/shared";
import { COLLECTIONS } from "@blackbox/shared/server";
import { readFixture, testConnections } from "@blackbox/shared/testing";
import { Redis } from "ioredis";
import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorkers, type RunningWorkers } from "../src/jobs/runner.js";
import { createWorld, insertServer, type TestWorld } from "./helpers.js";

let world: TestWorld;
let workers: RunningWorkers;
let connection: Redis;

beforeAll(async () => {
  world = await createWorld();
  connection = new Redis(testConnections().redisUrl, { maxRetriesPerRequest: null });
  workers = await startWorkers(world.ctx, world.queues, connection, {
    prefix: world.ctx.keys.bullPrefix,
    concurrency: 2,
  });
});
afterAll(async () => {
  await workers.close();
  await connection.quit();
  await world.close();
});

describe("BullMQ wiring", () => {
  it("processes a batch job from the queue end to end", async () => {
    const serverId = await insertServer(world, "pending");
    const batch = {
      ...(readFixture("batch.json") as v1.Batch),
      serverId,
      receivedAt: new Date().toISOString(),
    };
    await world.queues.batches.add(JOB_NAMES.batch, batch, { jobId: `batch-${serverId}-1` });

    const metrics = world.ctx.db.collection(COLLECTIONS.metrics);
    await expect
      .poll(() => metrics.countDocuments({ "meta.serverId": new ObjectId(serverId) }), { timeout: 10_000 })
      .toBe(2);
  });

  it("schedules the offline check every 30 s", async () => {
    const schedulers = await world.queues.batches.getJobSchedulers();
    expect(schedulers.map((s) => [s.key, s.every])).toContainEqual(["offline-check", 30_000]);
  });

  it("keeps failed jobs after the last attempt", async () => {
    await world.queues.batches.add("nonsense", {}, { attempts: 1 });
    await expect.poll(() => world.queues.batches.getFailedCount(), { timeout: 10_000 }).toBe(1);
  });
});
