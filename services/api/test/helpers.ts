import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  COLLECTIONS,
  closeQueues,
  createLogger,
  createMetrics,
  createQueues,
  redisKeys,
  type IncidentDoc,
  type ServerDoc,
} from "@blackbox/shared/server";
import { testConnections, uniqueName } from "@blackbox/shared/testing";
import { Redis } from "ioredis";
import { MongoClient, ObjectId } from "mongodb";
import request from "supertest";
import { buildApp, allowedOrigins, sessionSettings } from "../src/app.js";
import { configSchema } from "../src/config.js";
import { attachLive, type Live } from "../src/live.js";
import { createStores, ensureApiIndexes } from "../src/stores.js";

export const ENCRYPTION_KEY = Buffer.alloc(32, 7);
export const PASSWORD = "correct-horse-9";
export const ORIGIN = "http://localhost:3000";

export interface TestApi {
  app: ReturnType<typeof buildApp>;
  http: HttpServer;
  live: Live;
  port: number;
  stores: ReturnType<typeof createStores>;
  redis: Redis;
  keys: ReturnType<typeof redisKeys>;
  queues: ReturnType<typeof createQueues>;
  config: ReturnType<typeof configSchema.parse>;
  signup: (email?: string) => Promise<{ cookie: string; userId: string; email: string }>;
  /** supertest request with the given session cookie and a valid Origin. */
  as: (cookie: string) => {
    get: (url: string) => request.Test;
    post: (url: string) => request.Test;
    delete: (url: string) => request.Test;
  };
  createServerDoc: (userId: string, extra?: Partial<ServerDoc>) => Promise<ServerDoc>;
  createIncident: (serverId: ObjectId, extra?: Partial<IncidentDoc>) => Promise<IncidentDoc>;
  close: () => Promise<void>;
}

export async function startTestApi(overrides: Record<string, string> = {}): Promise<TestApi> {
  const { mongoUri, redisUrl } = testConnections();
  const mongo = new MongoClient(mongoUri);
  const db = mongo.db(uniqueName("api"));
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const keys = redisKeys(uniqueName("t"));
  const queues = createQueues(redis, keys.bullPrefix);
  const config = configSchema.parse({
    MONGODB_URI: mongoUri,
    REDIS_URL: redisUrl,
    JWT_SECRET: "test-secret-test-secret-test-secret-1234",
    PUBLIC_URL: ORIGIN,
    ALERTS_ENCRYPTION_KEY: ENCRYPTION_KEY.toString("base64"),
    BCRYPT_COST: "4",
    SIGNUP_MAX_PER_HOUR: "1000",
    NODE_ENV: "development",
    ...overrides,
  });
  const logger = createLogger("api", "silent");
  const app = buildApp({
    config,
    logger,
    metrics: createMetrics("api"),
    readiness: {},
    redis,
    db,
    queues,
    keys,
  });
  const http = createServer(app);
  const stores = createStores(db);
  await ensureApiIndexes(stores);
  const live = attachLive({
    httpServer: http,
    redis,
    stores,
    session: sessionSettings(config),
    allowedOrigins: allowedOrigins(config),
    logger,
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const port = (http.address() as AddressInfo).port;

  let counter = 0;
  const signup: TestApi["signup"] = async (email = `user${++counter}-${uniqueName("u")}@example.com`) => {
    const res = await request(app).post("/api/auth/signup").send({ email, password: PASSWORD });
    if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
    const cookie = (res.headers["set-cookie"] as unknown as string[])[0]?.split(";")[0] ?? "";
    return { cookie, userId: (res.body as { id: string }).id, email };
  };

  return {
    app,
    http,
    live,
    port,
    stores,
    redis,
    keys,
    queues,
    config,
    signup,
    as: (cookie) => ({
      get: (url) => request(app).get(url).set("Cookie", cookie).set("Origin", ORIGIN),
      post: (url) => request(app).post(url).set("Cookie", cookie).set("Origin", ORIGIN),
      delete: (url) => request(app).delete(url).set("Cookie", cookie).set("Origin", ORIGIN),
    }),
    createServerDoc: async (userId, extra = {}) => {
      const doc: ServerDoc = {
        _id: new ObjectId(),
        userId: new ObjectId(userId),
        name: "web-01",
        status: "online",
        keyHash: uniqueName("hash"),
        createdAt: new Date(),
        ...extra,
      };
      await stores.servers.insertOne(doc);
      return doc;
    },
    createIncident: async (serverId, extra = {}) => {
      const startedAt = new Date("2026-01-01T12:00:00Z");
      const doc: IncidentDoc = {
        _id: new ObjectId(),
        serverId,
        kind: "crash",
        title: "nginx crashed",
        severity: "critical",
        status: "open",
        startedAt,
        window: { from: new Date(startedAt.getTime() - 600_000), to: startedAt },
        ...extra,
      };
      await stores.incidents.insertOne(doc);
      return doc;
    },
    close: async () => {
      await live.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
      await closeQueues(queues);
      await db.dropDatabase();
      await mongo.close();
      await redis.quit();
    },
  };
}

export { COLLECTIONS };
