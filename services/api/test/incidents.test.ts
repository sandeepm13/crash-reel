import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { v1 } from "@blackbox/shared";
import { startTestApi, type TestApi } from "./helpers.js";

let api: TestApi;
beforeAll(async () => void (api = await startTestApi()));
afterAll(async () => api.close());

async function crashWithReport(userId: string) {
  const server = await api.createServerDoc(userId, { name: "web-01" });
  const incident = await api.createIncident(server._id);
  const evidenceId = new ObjectId();
  const reportId = new ObjectId();
  await api.stores.evidence.insertOne({
    _id: evidenceId,
    incidentId: incident._id,
    serverId: server._id,
    crash: { kind: "oom_kill", target: "nginx.service", at: incident.startedAt },
    checks: [{ id: "memory", ok: false, durationMs: 5, facts: { usedPct: 97 }, raw: "Mem: ..." }],
    collectedAt: incident.startedAt,
    receivedAt: incident.startedAt,
  });
  await api.stores.reports.insertOne({
    _id: reportId,
    incidentId: incident._id,
    source: "rule",
    ruleId: "oom_memory_leak",
    confidence: "high",
    createdAt: incident.startedAt,
    whatHappened: "nginx was killed because the server ran out of memory.",
    why: ["Memory was 97% used."],
    evidenceLines: [{ source: "memory", text: "97% used" }],
    fixNow: [{ text: "Restart nginx", command: "sudo systemctl restart nginx" }],
    prevent: "Add swap or more memory.",
  });
  await api.stores.incidents.updateOne({ _id: incident._id }, { $set: { evidenceId, reportId } });
  return { server, incident };
}

describe("incident list and detail", () => {
  it("lists a server's incidents newest first and filters by status", async () => {
    const me = await api.signup();
    const server = await api.createServerDoc(me.userId);
    const old = await api.createIncident(server._id, {
      startedAt: new Date("2026-01-01T00:00:00Z"),
      status: "resolved",
    });
    const recent = await api.createIncident(server._id, { startedAt: new Date("2026-02-01T00:00:00Z") });
    const all = await api.as(me.cookie).get(`/api/servers/${server._id.toHexString()}/incidents`);
    expect(all.body.incidents.map((i: { id: string }) => i.id)).toEqual([
      recent._id.toHexString(),
      old._id.toHexString(),
    ]);
    const open = await api
      .as(me.cookie)
      .get(`/api/servers/${server._id.toHexString()}/incidents?status=open`);
    expect(open.body.incidents).toHaveLength(1);
    expect(
      (await api.as(me.cookie).get(`/api/servers/${server._id.toHexString()}/incidents?status=bad`)).status,
    ).toBe(400);
  });

  it("pages incidents with a cursor", async () => {
    const me = await api.signup();
    const server = await api.createServerDoc(me.userId);
    for (let i = 0; i < 5; i++)
      await api.createIncident(server._id, { startedAt: new Date(Date.UTC(2026, 0, 1 + i)) });
    const first = await api.as(me.cookie).get(`/api/servers/${server._id.toHexString()}/incidents?limit=3`);
    expect(first.body.incidents).toHaveLength(3);
    const second = await api
      .as(me.cookie)
      .get(`/api/servers/${server._id.toHexString()}/incidents?limit=3&cursor=${first.body.nextCursor}`);
    expect(second.body.incidents).toHaveLength(2);
    expect(second.body.nextCursor).toBeUndefined();
  });

  it("returns the incident with its report and evidence, valid against the shared schemas", async () => {
    const me = await api.signup();
    const { incident } = await crashWithReport(me.userId);
    const res = await api.as(me.cookie).get(`/api/incidents/${incident._id.toHexString()}`);
    expect(res.status).toBe(200);
    expect(v1.IncidentDetailSchema.parse(res.body)).toBeTruthy();
    expect(res.body.report.fixNow[0].command).toBe("sudo systemctl restart nginx");
    expect(res.body.evidence.checks[0].id).toBe("memory");
    expect(res.body.serverName).toBe("web-01");
  });

  it("works while the report is still being written", async () => {
    const me = await api.signup();
    const server = await api.createServerDoc(me.userId);
    const incident = await api.createIncident(server._id);
    const res = await api.as(me.cookie).get(`/api/incidents/${incident._id.toHexString()}`);
    expect(res.status).toBe(200);
    expect(res.body.report).toBeUndefined();
  });
});

describe("IDOR: another user's incident", () => {
  it("is 404 on every incident route and changes nothing", async () => {
    const owner = await api.signup();
    const intruder = await api.signup();
    const { incident } = await crashWithReport(owner.userId);
    const id = incident._id.toHexString();
    const as = api.as(intruder.cookie);
    const results = [
      await as.get(`/api/incidents/${id}`),
      await as.get(`/api/incidents/${id}/replay`),
      await as.post(`/api/incidents/${id}/resolve`),
      await as.post(`/api/incidents/${id}/feedback`).send({ helpful: false, comment: "hijack" }),
    ];
    for (const res of results) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: { code: "not_found", message: "Not found." } });
    }
    const after = await api.stores.incidents.findOne({ _id: incident._id });
    expect(after?.status).toBe("open");
    const report = await api.stores.reports.findOne({ incidentId: incident._id });
    expect(report?.feedback).toBeUndefined();
  });
});

describe("resolve and feedback", () => {
  it("resolves once and is idempotent", async () => {
    const me = await api.signup();
    const { incident } = await crashWithReport(me.userId);
    const url = `/api/incidents/${incident._id.toHexString()}/resolve`;
    const first = await api.as(me.cookie).post(url);
    expect(first.status).toBe(200);
    expect(first.body.incident.status).toBe("resolved");
    const resolvedAt = first.body.incident.resolvedAt;
    const second = await api.as(me.cookie).post(url);
    expect(second.body.incident.resolvedAt).toBe(resolvedAt);
  });

  it("stores feedback on the report", async () => {
    const me = await api.signup();
    const { incident } = await crashWithReport(me.userId);
    const res = await api
      .as(me.cookie)
      .post(`/api/incidents/${incident._id.toHexString()}/feedback`)
      .send({ helpful: true, comment: "worked" });
    expect(res.status).toBe(200);
    expect(res.body.report.feedback).toMatchObject({ helpful: true, comment: "worked" });
    const bad = await api
      .as(me.cookie)
      .post(`/api/incidents/${incident._id.toHexString()}/feedback`)
      .send({ helpful: "yes" });
    expect(bad.status).toBe(400);
  });

  it("says 409 when there is no report to rate yet", async () => {
    const me = await api.signup();
    const server = await api.createServerDoc(me.userId);
    const incident = await api.createIncident(server._id);
    const res = await api
      .as(me.cookie)
      .post(`/api/incidents/${incident._id.toHexString()}/feedback`)
      .send({ helpful: true });
    expect(res.status).toBe(409);
  });
});

describe("replay", () => {
  async function seedWindow(userId: string, logCount: number) {
    const server = await api.createServerDoc(userId);
    const incident = await api.createIncident(server._id);
    const from = incident.window.from.getTime();
    await api.stores.metrics.insertMany(
      Array.from({ length: 120 }, (_, i) => ({
        t: new Date(from + i * 5000),
        meta: { serverId: server._id },
        cpu: i % 100,
        memUsedPct: 50,
        swapUsedPct: 0,
        diskUsedPct: 40,
        load1: 1,
        netInKb: 1,
        netOutKb: 1,
      })),
    );
    await api.stores.metrics.insertOne({
      t: new Date(from - 60_000),
      meta: { serverId: server._id },
      cpu: 99,
      memUsedPct: 1,
      swapUsedPct: 0,
      diskUsedPct: 1,
      load1: 1,
      netInKb: 1,
      netOutKb: 1,
    });
    await api.stores.processes.insertMany(
      Array.from({ length: 120 }, (_, i) => ({
        t: new Date(from + i * 5000),
        meta: { serverId: server._id },
        top: [{ name: "node", pid: 10, cpu: 1, memMb: 100 }],
      })),
    );
    // Every 50th line is an error; the rest are info.
    await api.stores.logs.insertMany(
      Array.from({ length: logCount }, (_, i) => ({
        _id: new ObjectId(),
        t: new Date(from + (i % 600) * 1000),
        serverId: server._id,
        source: "app",
        level: i % 50 === 0 ? ("error" as const) : ("info" as const),
        sev: i % 50 === 0 ? 3 : 1,
        line: `line ${i}`,
      })),
    );
    await api.stores.logs.insertOne({
      _id: new ObjectId(),
      t: new Date(from - 5000),
      serverId: server._id,
      source: "app",
      level: "error",
      sev: 3,
      line: "before the window",
    });
    return incident;
  }

  it("returns the window's metrics, processes and logs in the shared shape", async () => {
    const me = await api.signup();
    const incident = await seedWindow(me.userId, 300);
    const res = await api.as(me.cookie).get(`/api/incidents/${incident._id.toHexString()}/replay`);
    expect(res.status).toBe(200);
    const replay = v1.ReplaySchema.parse(res.body);
    expect(replay.metrics).toHaveLength(120); // the point before the window is excluded
    expect(replay.metrics[0]?.t).toBe(incident.window.from.toISOString());
    expect(replay.processes).toHaveLength(120);
    expect(replay.logs).toHaveLength(300);
    expect(replay.logs.some((l) => l.line === "before the window")).toBe(false);
    expect(replay.logsTruncated).toBe(false);
    const times = replay.logs.map((l) => l.t);
    expect(times).toEqual([...times].sort());
  });

  it("keeps errors first when the window has more than 2000 lines", async () => {
    const me = await api.signup();
    const incident = await seedWindow(me.userId, 3000);
    const res = await api.as(me.cookie).get(`/api/incidents/${incident._id.toHexString()}/replay`);
    const replay = v1.ReplaySchema.parse(res.body);
    expect(replay.logs).toHaveLength(2000);
    expect(replay.logsTruncated).toBe(true);
    // All 60 error lines (every 50th of 3000) survive.
    expect(replay.logs.filter((l) => l.level === "error")).toHaveLength(60);
    const times = replay.logs.map((l) => l.t);
    expect(times).toEqual([...times].sort());
  });
});

describe("incidents across servers", () => {
  it("lists every incident of my servers with the server name, and nobody else's", async () => {
    const me = await api.signup();
    const other = await api.signup();
    const a = await api.createServerDoc(me.userId, { name: "alpha" });
    const b = await api.createServerDoc(me.userId, { name: "beta" });
    const theirs = await api.createServerDoc(other.userId, { name: "gamma" });
    await api.createIncident(a._id, { startedAt: new Date("2026-03-01T00:00:00Z") });
    await api.createIncident(b._id, { startedAt: new Date("2026-03-02T00:00:00Z"), status: "resolved" });
    await api.createIncident(theirs._id);
    const all = await api.as(me.cookie).get("/api/incidents");
    expect(all.status).toBe(200);
    expect(all.body.incidents.map((i: { serverName: string }) => i.serverName)).toEqual(["beta", "alpha"]);
    const open = await api.as(me.cookie).get("/api/incidents?status=open");
    expect(open.body.incidents).toHaveLength(1);
    const paged = await api.as(me.cookie).get("/api/incidents?limit=1");
    expect(paged.body.incidents).toHaveLength(1);
    expect(paged.body.nextCursor).toBeTruthy();
  });
});
