import { RETENTION_SECONDS } from "@blackbox/shared";
import { COLLECTIONS } from "@blackbox/shared/server";
import type { Db } from "mongodb";

const PROCESSED_JOBS_TTL_SECONDS = 24 * 60 * 60;

async function collectionNames(db: Db): Promise<Set<string>> {
  return new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
}

/** Time-series collections must be created explicitly; re-runs only update the retention. */
async function ensureTimeSeries(db: Db, name: string, existing: Set<string>): Promise<void> {
  if (!existing.has(name)) {
    await db.createCollection(name, {
      timeseries: { timeField: "t", metaField: "meta", granularity: "seconds" },
      expireAfterSeconds: RETENTION_SECONDS,
    });
  } else {
    await db.command({ collMod: name, expireAfterSeconds: RETENTION_SECONDS });
  }
  await db.collection(name).createIndex({ "meta.serverId": 1, t: -1 });
}

/** Creates collections and indexes. Safe to run again: every step is "create if missing". */
export async function setupDatabase(db: Db): Promise<void> {
  const existing = await collectionNames(db);
  await ensureTimeSeries(db, COLLECTIONS.metrics, existing);
  await ensureTimeSeries(db, COLLECTIONS.processes, existing);

  const logs = db.collection(COLLECTIONS.logs);
  await logs.createIndex({ t: 1 }, { expireAfterSeconds: RETENTION_SECONDS, name: "ttl_t" });
  await logs.createIndex({ serverId: 1, source: 1, t: -1 });
  await logs.createIndex({ serverId: 1, t: -1, _id: -1 }); // newest-first pages without a source filter
  await logs.createIndex({ serverId: 1, sev: 1, t: -1 }); // "this level and above"
  await logs.createIndex({ line: "text" }, { name: "text_line" });

  const servers = db.collection(COLLECTIONS.servers);
  await servers.createIndex({ userId: 1, createdAt: -1 });
  await servers.createIndex(
    { keyHash: 1 },
    { unique: true, partialFilterExpression: { keyHash: { $type: "string" } } },
  );
  await servers.createIndex(
    { enrollTokenHash: 1 },
    { unique: true, partialFilterExpression: { enrollTokenHash: { $type: "string" } } },
  );
  await servers.createIndex({ status: 1, lastSeenAt: 1 }); // the offline sweep

  const incidents = db.collection(COLLECTIONS.incidents);
  await incidents.createIndex({ serverId: 1, startedAt: -1 });
  await incidents.createIndex({ serverId: 1, status: 1 });
  // The database itself guarantees one open threshold incident per server and rule.
  await incidents.createIndex(
    { serverId: 1, rule: 1 },
    {
      unique: true,
      name: "one_open_per_rule",
      partialFilterExpression: { status: "open", kind: "threshold" },
    },
  );

  await db.collection(COLLECTIONS.evidence).createIndex({ incidentId: 1 });
  await db.collection(COLLECTIONS.reports).createIndex({ incidentId: 1 }, { unique: true });
  await db.collection(COLLECTIONS.users).createIndex({ email: 1 }, { unique: true });
  await db.collection(COLLECTIONS.alertChannels).createIndex({ userId: 1 });
  await db
    .collection(COLLECTIONS.processedJobs)
    .createIndex({ at: 1 }, { expireAfterSeconds: PROCESSED_JOBS_TTL_SECONDS, name: "ttl_at" });
}
