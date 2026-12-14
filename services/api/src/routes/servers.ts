import { v1 } from "@blackbox/shared";
import {
  newEnrollToken,
  sha256Hex,
  type MetricDoc,
  type RedisKeys,
  type ServerDoc,
} from "@blackbox/shared/server";
import { Router } from "express";
import type { Redis } from "ioredis";
import { ObjectId } from "mongodb";
import { currentUser } from "../guards.js";
import { ownedServer } from "../ownership.js";
import type { Stores } from "../stores.js";

export const ENROLL_TOKEN_TTL_MS = 60 * 60 * 1000;
const LIST_LIMIT = 200;

export interface ServersDeps {
  stores: Stores;
  redis: Redis;
  keys: RedisKeys;
  publicUrl: string;
  now: () => Date;
}

export function installCommand(publicUrl: string, token: string): string {
  return `curl -fsSL ${publicUrl.replace(/\/+$/, "")}/install.sh | sudo bash -s -- --token ${token}`;
}

function toLatest(doc: MetricDoc): v1.LatestMetrics {
  return {
    t: doc.t.toISOString(),
    cpu: doc.cpu,
    memUsedPct: doc.memUsedPct,
    swapUsedPct: doc.swapUsedPct,
    diskUsedPct: doc.diskUsedPct,
    load1: doc.load1,
  };
}

function toSummary(doc: ServerDoc, latest: MetricDoc | null, openIncidents: number): v1.ServerSummary {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    status: doc.status,
    ...(doc.hostname ? { hostname: doc.hostname } : {}),
    ...(doc.os ? { os: doc.os } : {}),
    ...(doc.agentVersion ? { agentVersion: doc.agentVersion } : {}),
    ...(doc.lastSeenAt ? { lastSeenAt: doc.lastSeenAt.toISOString() } : {}),
    createdAt: doc.createdAt.toISOString(),
    // Only meaningful until the agent enrolls; the token is cleared then.
    ...(doc.enrollExpiresAt ? { enrollExpiresAt: doc.enrollExpiresAt.toISOString() } : {}),
    ...(latest ? { latest: toLatest(latest) } : {}),
    openIncidents,
  };
}

export function serversRouter(deps: ServersDeps): Router {
  const { stores, redis, keys } = deps;
  const router = Router();

  async function summarize(server: ServerDoc): Promise<v1.ServerSummary> {
    const [latest, openIncidents] = await Promise.all([
      stores.metrics.findOne({ "meta.serverId": server._id }, { sort: { t: -1 } }),
      stores.incidents.countDocuments({ serverId: server._id, status: "open" }),
    ]);
    return toSummary(server, latest, openIncidents);
  }

  function enrollment(token: string, expiresAt: Date): v1.Enrollment {
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      installCommand: installCommand(deps.publicUrl, token),
    };
  }

  router.post("/", async (req, res) => {
    const body = v1.CreateServerRequestSchema.parse(req.body);
    const token = newEnrollToken();
    const expiresAt = new Date(deps.now().getTime() + ENROLL_TOKEN_TTL_MS);
    const server: ServerDoc = {
      _id: new ObjectId(),
      userId: currentUser(res.locals),
      name: body.name,
      status: "pending",
      enrollTokenHash: sha256Hex(token),
      enrollExpiresAt: expiresAt,
      createdAt: deps.now(),
    };
    await stores.servers.insertOne(server);
    const response: v1.CreateServerResponse = {
      server: toSummary(server, null, 0),
      enrollment: enrollment(token, expiresAt),
    };
    res.status(201).json(response);
  });

  router.get("/", async (_req, res) => {
    const servers = await stores.servers
      .find({ userId: currentUser(res.locals) })
      .sort({ createdAt: -1 })
      .limit(LIST_LIMIT)
      .toArray();
    res.json({ servers: await Promise.all(servers.map(summarize)) });
  });

  router.get("/:id", async (req, res) => {
    const server = await ownedServer(stores, currentUser(res.locals), req.params.id);
    const detail: v1.ServerDetail = {
      ...(await summarize(server)),
      ...(server.discovered
        ? { discovered: { ...server.discovered, at: server.discovered.at.toISOString() } }
        : {}),
    };
    res.json(detail);
  });

  router.delete("/:id", async (req, res) => {
    const server = await ownedServer(stores, currentUser(res.locals), req.params.id);
    // The server goes first: from this moment its agent is refused, even if cleanup below fails.
    await stores.servers.deleteOne({ _id: server._id });
    if (server.keyHash) await redis.del(keys.apiKey(server.keyHash));
    const incidentIds = (
      await stores.incidents.find({ serverId: server._id }, { projection: { _id: 1 } }).toArray()
    ).map((i) => i._id);
    await Promise.all([
      stores.metrics.deleteMany({ "meta.serverId": server._id }),
      stores.processes.deleteMany({ "meta.serverId": server._id }),
      stores.logs.deleteMany({ serverId: server._id }),
      stores.evidence.deleteMany({ serverId: server._id }),
      stores.reports.deleteMany({ incidentId: { $in: incidentIds } }),
      stores.incidents.deleteMany({ serverId: server._id }),
    ]);
    req.log.info({ serverId: server._id.toHexString() }, "server deleted");
    res.status(204).end();
  });

  router.post("/:id/rotate-key", async (req, res) => {
    const server = await ownedServer(stores, currentUser(res.locals), req.params.id);
    const token = newEnrollToken();
    const expiresAt = new Date(deps.now().getTime() + ENROLL_TOKEN_TTL_MS);
    // Database first, cache second: the other order lets a request refill the cache with the old key.
    await stores.servers.updateOne(
      { _id: server._id },
      {
        $set: { status: "pending", enrollTokenHash: sha256Hex(token), enrollExpiresAt: expiresAt },
        $unset: { keyHash: "" },
      },
    );
    if (server.keyHash) await redis.del(keys.apiKey(server.keyHash));
    req.log.info({ serverId: server._id.toHexString() }, "api key rotated");
    res.json({ enrollment: enrollment(token, expiresAt) });
  });

  return router;
}
