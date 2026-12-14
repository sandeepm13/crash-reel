import { gzipSync } from "node:zlib";
import { QUEUES, liveChannel, v1 } from "@blackbox/shared";
import {
  COLLECTIONS,
  closeQueues,
  createLogger,
  createMetrics,
  createQueues,
  newApiKey,
  redisKeys,
  sha256Hex,
  type ServerDoc,
} from "@blackbox/shared/server";
import { readFixture, testConnections, uniqueName } from "@blackbox/shared/testing";
import { Redis } from "ioredis";
import { MongoClient, ObjectId, type Collection } from "mongodb";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { configSchema } from "../src/config.js";

const { mongoUri, redisUrl } = testConnections();
const mongo = new MongoClient(mongoUri);
const db = mongo.db(uniqueName("ingest"));
const servers: Collection<ServerDoc> = db.collection(COLLECTIONS.servers);
const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
const keys = redisKeys(uniqueName("t"));
const queues = createQueues(redis, keys.bullPrefix);
const metrics = createMetrics("ingest");
const config = configSchema.parse({
  MONGODB_URI: mongoUri,
  REDIS_URL: redisUrl,
  INGEST_RATE_LIMIT_PER_MINUTE: "5",
  ENROLL_RATE_LIMIT_PER_MINUTE: "1000",
});
const app = buildApp({
  config,
  logger: createLogger("ingest", "silent"),
  metrics,
  readiness: {},
  redis,
  db,
  queues,
  keys,
});

afterAll(async () => {
  await closeQueues(queues);
  await db.dropDatabase();
  await mongo.close();
  await redis.quit();
});

async function pendingServer(token: string, expiresInMs = 3_600_000): Promise<ObjectId> {
  const _id = new ObjectId();
  await servers.insertOne({
    _id,
    userId: new ObjectId(),
    name: "web-01",
    status: "pending",
    enrollTokenHash: sha256Hex(token),
    enrollExpiresAt: new Date(Date.now() + expiresInMs),
    createdAt: new Date(),
  });
  return _id;
}

async function enrolledServer(): Promise<{ serverId: string; apiKey: string }> {
  const apiKey = newApiKey();
  const _id = new ObjectId();
  await servers.insertOne({
    _id,
    userId: new ObjectId(),
    name: "web-01",
    status: "online",
    keyHash: sha256Hex(apiKey),
    createdAt: new Date(),
  });
  return { serverId: _id.toHexString(), apiKey };
}

function batchFor(serverId: string, sentAt = new Date().toISOString()): v1.Batch {
  return { ...(readFixture("batch.json") as v1.Batch), serverId, sentAt };
}

const enrollBody = (token: string) => ({
  ...(readFixture("enroll-request.json") as v1.EnrollRequest),
  token,
});

describe("POST /v1/enroll", () => {
  it("swaps a valid token for an API key, once", async () => {
    const token = "tok_happy_path_0123456789abcdef";
    const id = await pendingServer(token);
    const sub = new Redis(redisUrl);
    const published = new Promise<string>((resolve) => sub.on("message", (_c, msg: string) => resolve(msg)));
    await sub.subscribe(liveChannel(id.toHexString()));

    const res = await request(app).post("/v1/enroll").send(enrollBody(token));

    expect(res.status).toBe(200);
    const body = v1.EnrollResponseSchema.parse(res.body);
    expect(body.serverId).toBe(id.toHexString());
    const saved = await servers.findOne({ _id: id });
    expect(saved?.keyHash).toBe(sha256Hex(body.apiKey));
    expect(saved?.status).toBe("online");
    expect(saved?.hostname).toBe("web-01");
    expect(saved?.enrollTokenHash).toBeUndefined();
    expect(JSON.parse(await published)).toMatchObject({ type: "status", status: "online" });
    await sub.quit();

    const reused = await request(app).post("/v1/enroll").send(enrollBody(token));
    expect(reused.status).toBe(401);
    expect(reused.body.error.code).toBe("invalid_token");
  });

  it("rejects an expired token", async () => {
    const token = "tok_expired_0123456789abcdefghij";
    await pendingServer(token, -1000);
    const res = await request(app).post("/v1/enroll").send(enrollBody(token));
    expect(res.status).toBe(401);
  });

  it("validates the body", async () => {
    const res = await request(app).post("/v1/enroll").send({ token: "short" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("validation_failed");
  });
});

describe("API key auth", () => {
  it("rejects missing, malformed and unknown keys with the standard error", async () => {
    const batch = batchFor(new ObjectId().toHexString());
    for (const key of [undefined, "nope", newApiKey()]) {
      const req = request(app).post("/v1/ingest");
      const res = await (key ? req.set("X-API-Key", key) : req).send(batch);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: { code: "unauthorized", message: "Missing or invalid API key." } });
    }
  });

  it("caches the lookup in Redis, including 'not found'", async () => {
    const { serverId, apiKey } = await enrolledServer();
    await request(app).post("/v1/ingest").set("X-API-Key", apiKey).send(batchFor(serverId)).expect(202);
    expect(await redis.get(keys.apiKey(sha256Hex(apiKey)))).toBe(serverId);
    expect(await redis.ttl(keys.apiKey(sha256Hex(apiKey)))).toBeGreaterThan(250);

    const unknown = newApiKey();
    await request(app).post("/v1/ingest").set("X-API-Key", unknown).send(batchFor(serverId)).expect(401);
    expect(await redis.get(keys.apiKey(sha256Hex(unknown)))).toBe("-");
    expect(await redis.ttl(keys.apiKey(sha256Hex(unknown)))).toBeLessThanOrEqual(60);
  });

  it("refuses data for another server's id", async () => {
    const { apiKey } = await enrolledServer();
    const res = await request(app)
      .post("/v1/ingest")
      .set("X-API-Key", apiKey)
      .send(batchFor(new ObjectId().toHexString()));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("forbidden");
  });
});

describe("POST /v1/ingest", () => {
  it("enqueues a valid batch with receivedAt and replies 202", async () => {
    const { serverId, apiKey } = await enrolledServer();
    const batch = batchFor(serverId);
    const res = await request(app).post("/v1/ingest").set("X-API-Key", apiKey).send(batch);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ accepted: true });
    const job = await queues.batches.getJob(`batch-${serverId}-${Date.parse(batch.sentAt)}`);
    expect(job?.name).toBe("batch");
    expect(job?.data).toMatchObject({ serverId, sentAt: batch.sentAt });
    expect(typeof job?.data.receivedAt).toBe("string");
  });

  it("rejects an invalid batch with readable details", async () => {
    const { serverId, apiKey } = await enrolledServer();
    const bad = { ...batchFor(serverId), metrics: [{ t: "nope" }] };
    const res = await request(app).post("/v1/ingest").set("X-API-Key", apiKey).send(bad);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("validation_failed");
    expect(res.body.error.details[0].path).toBe("metrics.0.t");
  });

  it("accepts a gzip body", async () => {
    const { serverId, apiKey } = await enrolledServer();
    const res = await request(app)
      .post("/v1/ingest")
      .set("X-API-Key", apiKey)
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "gzip")
      .serialize(sendAsIs)
      .send(gzipSync(JSON.stringify(batchFor(serverId))));
    expect(res.body).toEqual({ accepted: true });
    expect(res.status).toBe(202);
  });

  it("rejects a zip bomb and an oversized raw body with 413", async () => {
    const { serverId, apiKey } = await enrolledServer();
    const bomb = gzipSync(`{"pad":"${"0".repeat(6 * 1024 * 1024)}"}`);
    expect(bomb.length).toBeLessThan(MAX_SMALL);
    const bombRes = await request(app)
      .post("/v1/ingest")
      .set("X-API-Key", apiKey)
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "gzip")
      .serialize(sendAsIs)
      .send(bomb);
    expect(bombRes.status).toBe(413);
    expect(bombRes.body.error.code).toBe("payload_too_large");

    const big = request(app)
      .post("/v1/ingest")
      .set("X-API-Key", apiKey)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ ...batchFor(serverId), pad: "x".repeat(1_100_000) }));
    expect((await big).status).toBe(413);
  });

  it("rejects other content types", async () => {
    const { serverId, apiKey } = await enrolledServer();
    const res = await request(app)
      .post("/v1/ingest")
      .set("X-API-Key", apiKey)
      .set("Content-Type", "text/plain")
      .send(JSON.stringify(batchFor(serverId)));
    expect(res.status).toBe(415);
  });

  it("ignores a duplicate upload of the same batch", async () => {
    const { serverId, apiKey } = await enrolledServer();
    const batch = batchFor(serverId, "2026-03-01T14:00:05.000Z");
    await request(app).post("/v1/ingest").set("X-API-Key", apiKey).send(batch).expect(202);
    await request(app).post("/v1/ingest").set("X-API-Key", apiKey).send(batch).expect(202);
    const jobs = await queues.batches.getJobs(["waiting", "prioritized", "delayed"]);
    expect(jobs.filter((j) => j.data.serverId === serverId)).toHaveLength(1);
  });

  it("rate-limits per API key with Retry-After", async () => {
    const { serverId, apiKey } = await enrolledServer();
    for (let i = 0; i < 5; i++) {
      const sentAt = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
      await request(app)
        .post("/v1/ingest")
        .set("X-API-Key", apiKey)
        .send(batchFor(serverId, sentAt))
        .expect(202);
    }
    const res = await request(app).post("/v1/ingest").set("X-API-Key", apiKey).send(batchFor(serverId));
    expect(res.status).toBe(429);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(res.body.error.code).toBe("rate_limited");
  });
});

describe("POST /v1/discovery and /v1/evidence", () => {
  it("puts discovery on the batches queue under its own job name", async () => {
    const { serverId, apiKey } = await enrolledServer();
    const discovery = { ...(readFixture("discovery.json") as v1.Discovery), serverId };
    await request(app).post("/v1/discovery").set("X-API-Key", apiKey).send(discovery).expect(202);
    const job = await queues.batches.getJob(`discovery-${serverId}-${Date.parse(discovery.sentAt)}`);
    expect(job?.name).toBe("discovery");
  });

  it("puts evidence on the evidence queue with high priority", async () => {
    const { serverId, apiKey } = await enrolledServer();
    const bundle = { ...(readFixture("evidence-oom-kill.json") as v1.EvidenceBundle), serverId };
    await request(app).post("/v1/evidence").set("X-API-Key", apiKey).send(bundle).expect(202);
    const job = await queues.evidence.getJob(`evidence-${serverId}-${Date.parse(bundle.collectedAt)}`);
    expect(job?.queueName).toBe(QUEUES.evidence);
    expect(job?.opts.priority).toBe(1);
  });
});

describe("/metrics", () => {
  it("exports request, auth and enqueue metrics", async () => {
    const text = (await request(app).get("/metrics")).text;
    expect(text).toContain('http_requests_total{method="POST",route="/v1/ingest"');
    expect(text).toContain("ingest_auth_failures_total");
    expect(text).toContain("ingest_enqueue_failures_total");
    expect(text).toContain("http_request_duration_seconds_bucket");
  });
});

const MAX_SMALL = 1024 * 1024;

/** supertest would JSON-encode a Buffer when the type is JSON; gzip bytes must go out untouched. */
function sendAsIs(body: unknown): string {
  return body as string;
}

beforeAll(async () => {
  await mongo.connect();
});
