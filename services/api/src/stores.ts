import {
  COLLECTIONS,
  type AlertChannelDoc,
  type EvidenceDoc,
  type IncidentDoc,
  type LogDoc,
  type MetricDoc,
  type ProcessDoc,
  type ReportDoc,
  type ServerDoc,
  type UserDoc,
} from "@blackbox/shared/server";
import type { Db } from "mongodb";

/** Typed handles to every collection the API reads or writes. */
export function createStores(db: Db) {
  return {
    users: db.collection<UserDoc>(COLLECTIONS.users),
    servers: db.collection<ServerDoc>(COLLECTIONS.servers),
    metrics: db.collection<MetricDoc>(COLLECTIONS.metrics),
    processes: db.collection<ProcessDoc>(COLLECTIONS.processes),
    logs: db.collection<LogDoc>(COLLECTIONS.logs),
    incidents: db.collection<IncidentDoc>(COLLECTIONS.incidents),
    evidence: db.collection<EvidenceDoc>(COLLECTIONS.evidence),
    reports: db.collection<ReportDoc>(COLLECTIONS.reports),
    alertChannels: db.collection<AlertChannelDoc>(COLLECTIONS.alertChannels),
  };
}
export type Stores = ReturnType<typeof createStores>;

/**
 * The one index the API's correctness depends on. The worker creates all indexes too, but the
 * API must not allow duplicate accounts just because it started first. Safe to run repeatedly.
 */
export async function ensureApiIndexes(stores: Stores): Promise<void> {
  await stores.users.createIndex({ email: 1 }, { unique: true });
}
