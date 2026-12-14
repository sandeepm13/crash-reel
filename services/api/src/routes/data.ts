import { AppError, RETENTION_DAYS, v1 } from "@blackbox/shared";
import { LOG_SEVERITY } from "@blackbox/shared/server";
import { Router } from "express";
import type { Filter } from "mongodb";
import type { LogDoc } from "@blackbox/shared/server";
import { currentUser } from "../guards.js";
import { ownedServer } from "../ownership.js";
import { decodeCursor, encodeCursor, olderThan } from "../pagination.js";
import { pickStep } from "../steps.js";
import type { Stores } from "../stores.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_MS = RETENTION_DAYS * DAY_MS;

export interface DataDeps {
  stores: Stores;
  now: () => Date;
}

/** from/to default to "the last `defaultMs`"; a range that is backwards or longer than retention is refused. */
export function resolveRange(
  query: { from?: string | undefined; to?: string | undefined },
  now: Date,
  defaultMs: number,
): { from: Date; to: Date } {
  const to = query.to ? new Date(query.to) : now;
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - defaultMs);
  if (from >= to) throw new AppError("validation_failed", "`from` must be before `to`.", 400);
  if (to.getTime() - from.getTime() > MAX_RANGE_MS) {
    throw new AppError("validation_failed", `The range can be at most ${RETENTION_DAYS} days.`, 400);
  }
  return { from, to };
}

const round = (n: number | null | undefined): number => Math.round((n ?? 0) * 100) / 100;

const FIELDS = ["cpu", "memUsedPct", "swapUsedPct", "diskUsedPct", "load1", "netInKb", "netOutKb"] as const;

export function dataRouter({ stores, now }: DataDeps): Router {
  const router = Router({ mergeParams: true });

  router.get("/metrics", async (req, res) => {
    const server = await ownedServer(stores, currentUser(res.locals), (req.params as { id?: string }).id);
    const query = v1.MetricsQuerySchema.parse(req.query);
    const { from, to } = resolveRange(query, now(), 60 * 60 * 1000);
    const step = pickStep(to.getTime() - from.getTime(), query.step);
    const stats = Object.fromEntries(
      FIELDS.flatMap((f) => [
        [`${f}_avg`, { $avg: `$${f}` }],
        [`${f}_max`, { $max: `$${f}` }],
      ]),
    );
    const rows = await stores.metrics
      .aggregate<Record<string, number> & { _id: Date }>([
        { $match: { "meta.serverId": server._id, t: { $gte: from, $lt: to } } },
        {
          $group: {
            _id: { $dateTrunc: { date: "$t", unit: "second", binSize: step } },
            ...stats,
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();
    const points = rows.map((row) => ({
      t: row._id.toISOString(),
      ...Object.fromEntries(
        FIELDS.map((f) => [f, { avg: round(row[`${f}_avg`]), max: round(row[`${f}_max`]) }]),
      ),
    })) as v1.MetricBucket[];
    const response: v1.MetricsResponse = {
      from: from.toISOString(),
      to: to.toISOString(),
      stepSeconds: step,
      points,
    };
    res.json(response);
  });

  router.get("/log-sources", async (req, res) => {
    const server = await ownedServer(stores, currentUser(res.locals), (req.params as { id?: string }).id);
    const sources = (await stores.logs.distinct("source", { serverId: server._id })).sort();
    res.json({ sources });
  });

  router.get("/logs", async (req, res) => {
    const server = await ownedServer(stores, currentUser(res.locals), (req.params as { id?: string }).id);
    const query = v1.LogsQuerySchema.parse(req.query);
    const { from, to } = resolveRange(query, now(), DAY_MS);
    const filter: Filter<LogDoc> = { serverId: server._id, t: { $gte: from, $lt: to } };
    if (query.source) filter.source = query.source;
    if (query.level) filter.sev = { $gte: LOG_SEVERITY[query.level] };
    // A plain substring match (escaped, so "." and "(" mean themselves) suits log lines better
    // than word search. The serverId + time filters keep the scan small.
    if (query.q) filter.line = { $regex: query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    const finalFilter: Filter<LogDoc> = query.cursor
      ? { $and: [filter, olderThan("t", decodeCursor(query.cursor))] }
      : filter;

    // One extra row tells us whether there is a next page without a second count query.
    const rows = await stores.logs
      .find(finalFilter)
      .sort({ t: -1, _id: -1 })
      .limit(query.limit + 1)
      .toArray();
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const response: v1.LogsResponse = {
      lines: page.map((r) => ({
        id: r._id.toHexString(),
        t: r.t.toISOString(),
        source: r.source,
        level: r.level,
        line: r.line,
      })),
      ...(rows.length > query.limit && last ? { nextCursor: encodeCursor(last.t, last._id) } : {}),
    };
    res.json(response);
  });

  return router;
}
