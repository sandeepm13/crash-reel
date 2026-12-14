import { newApiKey, sha256Hex } from "@blackbox/shared/server";
import { ObjectId } from "mongodb";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApi, type TestApi } from "./helpers.js";

let api: TestApi;
beforeAll(async () => void (api = await startTestApi()));
afterAll(async () => api.close());

describe("add a server", () => {
  it("creates a pending server and returns a ready-to-copy install command", async () => {
    const user = await api.signup();
    const res = await api.as(user.cookie).post("/api/servers").send({ name: "web-01" });
    expect(res.status).toBe(201);
    const { server, enrollment } = res.body;
    expect(server).toMatchObject({ name: "web-01", status: "pending", openIncidents: 0 });
    expect(enrollment.installCommand).toBe(
      `curl -fsSL http://localhost:3000/install.sh | sudo bash -s -- --token ${enrollment.token}`,
    );
    // 32 random bytes in base64url, shown once.
    expect(enrollment.token).toMatch(/^[\w-]{43}$/);
    const ttl = new Date(enrollment.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(59 * 60_000);
    expect(ttl).toBeLessThanOrEqual(60 * 60_000);
  });

  it("stores only the token's hash", async () => {
    const user = await api.signup();
    const res = await api.as(user.cookie).post("/api/servers").send({ name: "db-01" });
    const doc = await api.stores.servers.findOne({ _id: new ObjectId(res.body.server.id) });
    expect(doc?.enrollTokenHash).toBe(sha256Hex(res.body.enrollment.token));
    expect(JSON.stringify(doc)).not.toContain(res.body.enrollment.token);
    // The token and its hash must never come back from the list or detail routes.
    const list = await api.as(user.cookie).get("/api/servers");
    expect(JSON.stringify(list.body)).not.toContain(res.body.enrollment.token);
    expect(JSON.stringify(list.body)).not.toMatch(/Hash/);
  });

  it("validates the name", async () => {
    const user = await api.signup();
    for (const name of ["", "   ", "x".repeat(65), "<script>"]) {
      const res = await api.as(user.cookie).post("/api/servers").send({ name });
      expect(res.status).toBe(400);
    }
  });

  it("requires a session", async () => {
    expect((await request(api.app).post("/api/servers").send({ name: "x" })).status).toBe(401);
    expect((await request(api.app).get("/api/servers")).status).toBe(401);
  });
});

describe("list and detail", () => {
  it("lists only my servers with status, lastSeenAt, latest metrics and open incidents", async () => {
    const me = await api.signup();
    const other = await api.signup();
    const mine = await api.createServerDoc(me.userId, { lastSeenAt: new Date(), name: "mine" });
    await api.createServerDoc(other.userId, { name: "theirs" });
    await api.stores.metrics.insertMany([
      {
        t: new Date(Date.now() - 10_000),
        meta: { serverId: mine._id },
        cpu: 10,
        memUsedPct: 20,
        swapUsedPct: 0,
        diskUsedPct: 30,
        load1: 0.1,
        netInKb: 1,
        netOutKb: 1,
      },
      {
        t: new Date(),
        meta: { serverId: mine._id },
        cpu: 55,
        memUsedPct: 60,
        swapUsedPct: 1,
        diskUsedPct: 31,
        load1: 1.5,
        netInKb: 2,
        netOutKb: 2,
      },
    ]);
    await api.createIncident(mine._id);
    const res = await api.as(me.cookie).get("/api/servers");
    expect(res.body.servers).toHaveLength(1);
    expect(res.body.servers[0]).toMatchObject({
      name: "mine",
      status: "online",
      openIncidents: 1,
      latest: { cpu: 55, memUsedPct: 60, load1: 1.5 },
    });
    expect(res.body.servers[0].lastSeenAt).toBeTruthy();
  });

  it("returns the discovered inventory in the detail", async () => {
    const me = await api.signup();
    const server = await api.createServerDoc(me.userId, {
      discovered: {
        at: new Date(),
        services: [{ name: "nginx", unit: "nginx.service", state: "running" }],
        containers: [],
        ports: [{ port: 80, protocol: "tcp", process: "nginx" }],
        software: [],
      },
    });
    const res = await api.as(me.cookie).get(`/api/servers/${server._id.toHexString()}`);
    expect(res.status).toBe(200);
    expect(res.body.discovered.services[0].name).toBe("nginx");
    expect(res.body.discovered.ports[0].port).toBe(80);
  });
});

describe("delete and rotate", () => {
  it("deletes the server and everything recorded for it, and drops the key cache", async () => {
    const me = await api.signup();
    const apiKey = newApiKey();
    const keyHash = sha256Hex(apiKey);
    const server = await api.createServerDoc(me.userId, { keyHash });
    const keep = await api.createServerDoc(me.userId, { name: "keep" });
    const incident = await api.createIncident(server._id);
    await api.stores.reports.insertOne({
      _id: new ObjectId(),
      incidentId: incident._id,
      source: "rule",
      ruleId: "r",
      confidence: "high",
      createdAt: new Date(),
      whatHappened: "x",
      why: ["y"],
      evidenceLines: [],
      fixNow: [{ text: "z" }],
      prevent: "p",
    });
    await api.stores.logs.insertOne({
      _id: new ObjectId(),
      t: new Date(),
      serverId: server._id,
      source: "s",
      level: "info",
      sev: 1,
      line: "hi",
    });
    await api.stores.logs.insertOne({
      _id: new ObjectId(),
      t: new Date(),
      serverId: keep._id,
      source: "s",
      level: "info",
      sev: 1,
      line: "keep me",
    });
    await api.stores.metrics.insertOne({
      t: new Date(),
      meta: { serverId: server._id },
      cpu: 1,
      memUsedPct: 1,
      swapUsedPct: 1,
      diskUsedPct: 1,
      load1: 1,
      netInKb: 1,
      netOutKb: 1,
    });
    await api.redis.set(api.keys.apiKey(keyHash), server._id.toHexString(), "EX", 300);

    const res = await api.as(me.cookie).delete(`/api/servers/${server._id.toHexString()}`);
    expect(res.status).toBe(204);
    expect(await api.stores.servers.countDocuments({ _id: server._id })).toBe(0);
    expect(await api.stores.logs.countDocuments({ serverId: server._id })).toBe(0);
    expect(await api.stores.metrics.countDocuments({ "meta.serverId": server._id })).toBe(0);
    expect(await api.stores.incidents.countDocuments({ serverId: server._id })).toBe(0);
    expect(await api.stores.reports.countDocuments({ incidentId: incident._id })).toBe(0);
    expect(await api.redis.exists(api.keys.apiKey(keyHash))).toBe(0);
    expect(await api.stores.logs.countDocuments({ serverId: keep._id })).toBe(1);
  });

  it("rotate-key revokes the old key at once and issues a new install command", async () => {
    const me = await api.signup();
    const keyHash = sha256Hex(newApiKey());
    const server = await api.createServerDoc(me.userId, { keyHash });
    await api.redis.set(api.keys.apiKey(keyHash), server._id.toHexString(), "EX", 300);
    const res = await api.as(me.cookie).post(`/api/servers/${server._id.toHexString()}/rotate-key`);
    expect(res.status).toBe(200);
    expect(res.body.enrollment.installCommand).toContain(res.body.enrollment.token);
    const doc = await api.stores.servers.findOne({ _id: server._id });
    expect(doc?.keyHash).toBeUndefined();
    expect(doc?.status).toBe("pending");
    expect(doc?.enrollTokenHash).toBe(sha256Hex(res.body.enrollment.token));
    expect(await api.redis.exists(api.keys.apiKey(keyHash))).toBe(0);
  });
});

describe("ownership (IDOR)", () => {
  it("answers 404, never 403, for another user's server on every server route", async () => {
    const owner = await api.signup();
    const intruder = await api.signup();
    const server = await api.createServerDoc(owner.userId);
    const id = server._id.toHexString();
    const as = api.as(intruder.cookie);
    const results = await Promise.all([
      as.get(`/api/servers/${id}`),
      as.delete(`/api/servers/${id}`),
      as.post(`/api/servers/${id}/rotate-key`),
      as.get(`/api/servers/${id}/metrics`),
      as.get(`/api/servers/${id}/logs`),
      as.get(`/api/servers/${id}/log-sources`),
      as.get(`/api/servers/${id}/incidents`),
    ]);
    for (const res of results) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("not_found");
    }
    // The owner's server is untouched.
    expect(await api.stores.servers.countDocuments({ _id: server._id })).toBe(1);
  });

  it("answers 404 for malformed and unknown ids, the same as for someone else's", async () => {
    const me = await api.signup();
    const unknown = await api.as(me.cookie).get(`/api/servers/${new ObjectId().toHexString()}`);
    const malformed = await api.as(me.cookie).get("/api/servers/not-an-id");
    expect(unknown.status).toBe(404);
    expect(malformed.status).toBe(404);
    expect(unknown.body).toEqual(malformed.body);
  });
});
