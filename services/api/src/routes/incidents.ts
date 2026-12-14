import { v1 } from "@blackbox/shared";
import { incidentToContract, reportToContract, type IncidentDoc, type LogDoc } from "@blackbox/shared/server";
import { Router } from "express";
import type { Filter } from "mongodb";
import { AppError } from "@blackbox/shared";
import { currentUser } from "../guards.js";
import { ownedIncident, ownedServer } from "../ownership.js";
import { decodeCursor, encodeCursor, olderThan } from "../pagination.js";
import type { Stores } from "../stores.js";

export interface IncidentsDeps {
  stores: Stores;
  now: () => Date;
}

/** Errors are the lines people came for, so when the window is too big they are kept first. */
const ERROR_SEVERITY = 3;

const toLogLine = (doc: LogDoc): v1.LogLine => ({
  t: doc.t.toISOString(),
  source: doc.source,
  level: doc.level,
  line: doc.line,
});

export async function replayLogs(
  stores: Stores,
  incident: IncidentDoc,
): Promise<{ logs: v1.LogLine[]; truncated: boolean }> {
  const inWindow: Filter<LogDoc> = {
    serverId: incident.serverId,
    t: { $gte: incident.window.from, $lte: incident.window.to },
  };
  const max = v1.REPLAY_LOG_LINES_MAX;
  const total = await stores.logs.countDocuments(inWindow, { limit: max + 1 });
  if (total <= max) {
    const all = await stores.logs.find(inWindow).sort({ t: 1, _id: 1 }).limit(max).toArray();
    return { logs: all.map(toLogLine), truncated: false };
  }
  const errors = await stores.logs
    .find({ ...inWindow, sev: { $gte: ERROR_SEVERITY } })
    .sort({ t: -1, _id: -1 })
    .limit(max)
    .toArray();
  const room = max - errors.length;
  const others =
    room > 0
      ? await stores.logs
          .find({ ...inWindow, sev: { $lt: ERROR_SEVERITY } })
          .sort({ t: -1, _id: -1 })
          .limit(room)
          .toArray()
      : [];
  const kept = [...errors, ...others].sort(
    (a, b) => a.t.getTime() - b.t.getTime() || (a._id < b._id ? -1 : 1),
  );
  return { logs: kept.map(toLogLine), truncated: true };
}

export function incidentsRouter({ stores, now }: IncidentsDeps): { perServer: Router; byId: Router } {
  const perServer = Router({ mergeParams: true });
  const byId = Router();

  perServer.get("/", async (req, res) => {
    const server = await ownedServer(stores, currentUser(res.locals), (req.params as { id?: string }).id);
    const query = v1.IncidentsQuerySchema.parse(req.query);
    const filter: Filter<IncidentDoc> = { serverId: server._id };
    if (query.status) filter.status = query.status;
    const finalFilter = query.cursor
      ? { $and: [filter, olderThan("startedAt", decodeCursor(query.cursor))] }
      : filter;
    const rows = await stores.incidents
      .find(finalFilter)
      .sort({ startedAt: -1, _id: -1 })
      .limit(query.limit + 1)
      .toArray();
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    res.json({
      incidents: page.map(incidentToContract),
      ...(rows.length > query.limit && last ? { nextCursor: encodeCursor(last.startedAt, last._id) } : {}),
    });
  });

  byId.get("/", async (_req, res) => {
    const query = v1.IncidentsQuerySchema.parse(_req.query);
    const servers = await stores.servers
      .find({ userId: currentUser(res.locals) }, { projection: { _id: 1, name: 1 } })
      .toArray();
    const names = new Map(servers.map((s) => [s._id.toHexString(), s.name]));
    const filter: Filter<IncidentDoc> = { serverId: { $in: servers.map((s) => s._id) } };
    if (query.status) filter.status = query.status;
    const finalFilter = query.cursor
      ? { $and: [filter, olderThan("startedAt", decodeCursor(query.cursor))] }
      : filter;
    const rows = await stores.incidents
      .find(finalFilter)
      .sort({ startedAt: -1, _id: -1 })
      .limit(query.limit + 1)
      .toArray();
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const response: v1.AllIncidentsResponse = {
      incidents: page.map((i) => ({
        ...incidentToContract(i),
        serverName: names.get(i.serverId.toHexString()) ?? "",
      })),
      ...(rows.length > query.limit && last ? { nextCursor: encodeCursor(last.startedAt, last._id) } : {}),
    };
    res.json(response);
  });

  byId.get("/:id", async (req, res) => {
    const { incident, server } = await ownedIncident(stores, currentUser(res.locals), req.params.id);
    const [report, evidence] = await Promise.all([
      incident.reportId ? stores.reports.findOne({ _id: incident.reportId }) : null,
      incident.evidenceId ? stores.evidence.findOne({ _id: incident.evidenceId }) : null,
    ]);
    const detail: v1.IncidentDetail = {
      incident: incidentToContract(incident),
      serverName: server.name,
      ...(report ? { report: reportToContract(report) } : {}),
      ...(evidence
        ? {
            evidence: {
              serverId: evidence.serverId.toHexString(),
              crash: { ...evidence.crash, at: evidence.crash.at.toISOString() },
              checks: evidence.checks,
              collectedAt: evidence.collectedAt.toISOString(),
            },
          }
        : {}),
    };
    res.json(detail);
  });

  byId.get("/:id/replay", async (req, res) => {
    const { incident } = await ownedIncident(stores, currentUser(res.locals), req.params.id);
    const { from, to } = incident.window;
    const [metrics, processes, logs] = await Promise.all([
      stores.metrics
        .find({ "meta.serverId": incident.serverId, t: { $gte: from, $lte: to } })
        .sort({ t: 1 })
        .toArray(),
      stores.processes
        .find({ "meta.serverId": incident.serverId, t: { $gte: from, $lte: to } })
        .sort({ t: 1 })
        .toArray(),
      replayLogs(stores, incident),
    ]);
    const replay: v1.Replay = {
      incident: incidentToContract(incident),
      window: { from: from.toISOString(), to: to.toISOString() },
      metrics: metrics.map((m) => ({
        t: m.t.toISOString(),
        cpu: m.cpu,
        memUsedPct: m.memUsedPct,
        swapUsedPct: m.swapUsedPct,
        diskUsedPct: m.diskUsedPct,
        load1: m.load1,
        netInKb: m.netInKb,
        netOutKb: m.netOutKb,
      })),
      processes: processes.map((p) => ({ t: p.t.toISOString(), top: p.top })),
      logs: logs.logs,
      logsTruncated: logs.truncated,
    };
    res.json(replay);
  });

  byId.post("/:id/resolve", async (req, res) => {
    const { incident } = await ownedIncident(stores, currentUser(res.locals), req.params.id);
    // Resolving twice is not an error: the second call just returns the incident as it is.
    const updated = await stores.incidents.findOneAndUpdate(
      { _id: incident._id, status: "open" },
      { $set: { status: "resolved", resolvedAt: now() } },
      { returnDocument: "after" },
    );
    res.json({ incident: incidentToContract(updated ?? incident) });
  });

  byId.post("/:id/feedback", async (req, res) => {
    const { incident } = await ownedIncident(stores, currentUser(res.locals), req.params.id);
    const feedback = v1.FeedbackRequestSchema.parse(req.body);
    const report = incident.reportId
      ? await stores.reports.findOneAndUpdate(
          { _id: incident.reportId },
          { $set: { feedback: { ...feedback, at: now() } } },
          { returnDocument: "after" },
        )
      : null;
    if (!report) throw new AppError("conflict", "This incident has no report to rate yet.", 409);
    res.json({ report: reportToContract(report) });
  });

  return { perServer, byId };
}
