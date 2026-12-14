import { REPLAY_WINDOW_MINUTES } from "@blackbox/shared";
import { COLLECTIONS, incidentToContract, type IncidentDoc } from "@blackbox/shared/server";
import { MongoServerError, ObjectId, type Db } from "mongodb";
import type { LivePublisher } from "../live/publisher.js";
import type { Breach, ThresholdRuleId } from "./thresholds.js";

export const AUTO_RESOLVE_MINUTES = 10;
const ALL_RULES: ThresholdRuleId[] = ["memory_high", "disk_full", "error_storm", "cpu_high"];

export interface IncidentEvents {
  opened: (incident: IncidentDoc) => void | Promise<void>;
}

/**
 * Opens one incident per server and rule (the unique index makes a second one impossible, even
 * with two workers racing), refreshes it while the breach lasts, and resolves it once the rule
 * has been quiet for 10 minutes.
 */
export async function applyBreaches(
  db: Db,
  live: LivePublisher,
  serverId: string,
  breaches: Breach[],
  at: Date,
  events?: IncidentEvents,
): Promise<IncidentDoc[]> {
  const incidents = db.collection<IncidentDoc>(COLLECTIONS.incidents);
  const sid = new ObjectId(serverId);
  const opened: IncidentDoc[] = [];

  for (const breach of breaches) {
    const refreshed = await incidents.updateOne(
      { serverId: sid, rule: breach.rule, kind: "threshold", status: "open" },
      { $max: { lastBreachAt: at } },
    );
    if (refreshed.matchedCount === 1) continue;
    const doc: IncidentDoc = {
      _id: new ObjectId(),
      serverId: sid,
      kind: "threshold",
      title: breach.title,
      severity: breach.severity,
      status: "open",
      startedAt: at,
      window: { from: new Date(at.getTime() - REPLAY_WINDOW_MINUTES * 60_000), to: at },
      rule: breach.rule,
      lastBreachAt: at,
      trigger: { value: breach.value, ...(breach.source ? { source: breach.source } : {}) },
    };
    try {
      await incidents.insertOne(doc);
    } catch (err) {
      if (err instanceof MongoServerError && err.code === 11000) continue; // another worker opened it first
      throw err;
    }
    opened.push(doc);
    await live.publish({ type: "incident:new", serverId, incident: incidentToContract(doc) });
    await events?.opened(doc);
  }

  const breached = new Set(breaches.map((b) => b.rule));
  const quietRules = ALL_RULES.filter((r) => !breached.has(r));
  await incidents.updateMany(
    {
      serverId: sid,
      kind: "threshold",
      status: "open",
      rule: { $in: quietRules },
      lastBreachAt: { $lte: new Date(at.getTime() - AUTO_RESOLVE_MINUTES * 60_000) },
    },
    { $set: { status: "resolved", resolvedAt: at } },
  );
  return opened;
}
