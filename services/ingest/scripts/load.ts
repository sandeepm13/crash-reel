// Load test: 200 requests/second of realistic gzip batches against a running ingest.
//   npm run deps && npm run dev -w @blackbox/ingest   (other terminal)
//   npm run load -w @blackbox/ingest
// Uses many throwaway servers so the per-key rate limit (30/min) is not what we measure,
// and removes them and their queued jobs afterwards.
import { gzipSync } from "node:zlib";
import { v1 } from "@blackbox/shared";
import {
  COLLECTIONS,
  createQueues,
  newApiKey,
  redisKeys,
  sha256Hex,
  type ServerDoc,
} from "@blackbox/shared/server";
import { readFixture } from "@blackbox/shared/testing";
import autocannon from "autocannon";
import { Redis } from "ioredis";
import { MongoClient, ObjectId } from "mongodb";

const INGEST_URL = process.env.INGEST_URL ?? "http://localhost:4100";
const RATE = Number(process.env.LOAD_RPS ?? 200);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 20);
// Each key may send 30/min; 200 rps for 20 s is 4000 requests, so 600 keys keep each under 7.
const SERVERS = Number(process.env.LOAD_SERVERS ?? 600);

const mongo = new MongoClient(process.env.MONGODB_URI ?? "mongodb://localhost:27017/blackbox");
const servers = mongo.db().collection<ServerDoc>(COLLECTIONS.servers);
const fleet = Array.from({ length: SERVERS }, () => ({ id: new ObjectId(), key: newApiKey() }));
await servers.insertMany(
  fleet.map(({ id, key }) => ({
    _id: id,
    userId: new ObjectId(),
    name: "loadtest",
    status: "online" as const,
    keyHash: sha256Hex(key),
    createdAt: new Date(),
  })),
);

// Bodies are built before the clock starts, so gzip and validation in this process don't
// slow the event loop that measures latency.
const template = readFixture("batch.json") as v1.Batch;
const jobIds: string[] = [];
const prepared = Array.from({ length: RATE * SECONDS + 500 }, (_, i) => {
  const server = fleet[i % fleet.length]!;
  const serverId = server.id.toHexString();
  const sentAt = new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();
  jobIds.push(`batch-${serverId}-${Date.parse(sentAt)}`);
  const batch = v1.BatchSchema.parse({ ...template, serverId, sentAt });
  return { key: server.key, body: gzipSync(JSON.stringify(batch)) };
});

const latencies: number[] = [];
let next = 0;
let finish: (r: autocannon.Result) => void = () => {};
let fail: (e: Error) => void = () => {};
const done = new Promise<autocannon.Result>((resolve, reject) => ((finish = resolve), (fail = reject)));

const instance = autocannon(
  {
    url: INGEST_URL,
    connections: 50,
    overallRate: RATE,
    duration: SECONDS,
    requests: [
      {
        method: "POST",
        path: "/v1/ingest",
        setupRequest: (req) => {
          const { key, body } = prepared[next++ % prepared.length]!;
          return {
            ...req,
            headers: { "content-type": "application/json", "content-encoding": "gzip", "x-api-key": key },
            body,
          };
        },
      },
    ],
  },
  (err, result) => (err ? fail(err) : finish(result)),
);
instance.on("response", (_client, _status, _bytes, responseTime) => latencies.push(responseTime));
const result = await done;

latencies.sort((a, b) => a - b);
const pct = (p: number) =>
  latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))] ?? 0;
console.log(
  JSON.stringify(
    {
      targetRps: RATE,
      actualRps: Math.round(result.requests.average),
      requests: result.requests.total,
      non2xx: result.non2xx,
      errors: result.errors,
      p50ms: Math.round(pct(50) * 10) / 10,
      p95ms: Math.round(pct(95) * 10) / 10,
      p99ms: Math.round(pct(99) * 10) / 10,
      maxMs: Math.round((latencies.at(-1) ?? 0) * 10) / 10,
    },
    null,
    2,
  ),
);

// Clean up: the fake servers and every job they queued.
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: null });
const queues = createQueues(redis, redisKeys(process.env.REDIS_PREFIX).bullPrefix);
await Promise.all(jobIds.map((id) => queues.batches.remove(id)));
await servers.deleteMany({ name: "loadtest", _id: { $in: fleet.map((s) => s.id) } });
await Promise.all(Object.values(queues).map((q) => q.close()));
await redis.quit();
await mongo.close();
