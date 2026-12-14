import type { v1 } from "@blackbox/shared";
import { COLLECTIONS, type ServerDoc } from "@blackbox/shared/server";
import { ObjectId, type Db } from "mongodb";
import type { LivePublisher } from "./live/publisher.js";

/** Records that a server sent data; publishes "online" if it was not online before. */
export async function markSeen(db: Db, live: LivePublisher, serverId: string, at: Date): Promise<void> {
  const before = await db.collection<ServerDoc>(COLLECTIONS.servers).findOneAndUpdate(
    // Never move lastSeenAt backwards when an old retried batch arrives late.
    { _id: new ObjectId(serverId), $or: [{ lastSeenAt: { $exists: false } }, { lastSeenAt: { $lt: at } }] },
    { $set: { lastSeenAt: at, status: "online" } },
    { returnDocument: "before", projection: { status: 1 } },
  );
  if (before && before.status !== "online") {
    await live.publish({ type: "status", serverId, status: "online", at: at.toISOString() });
  }
}

/** Marks servers offline after `offlineAfterSeconds` without data. Returns how many changed. */
export async function sweepOffline(
  db: Db,
  live: LivePublisher,
  now: Date,
  offlineAfterSeconds: number,
): Promise<number> {
  const servers = db.collection<ServerDoc>(COLLECTIONS.servers);
  const cutoff = new Date(now.getTime() - offlineAfterSeconds * 1000);
  const stale = await servers
    .find({ status: "online", lastSeenAt: { $lt: cutoff } }, { projection: { _id: 1 } })
    .toArray();
  let changed = 0;
  for (const { _id } of stale) {
    // Re-check in the update itself, in case data arrived since the find.
    const result = await servers.updateOne(
      { _id, status: "online", lastSeenAt: { $lt: cutoff } },
      { $set: { status: "offline" satisfies v1.ServerStatus } },
    );
    if (result.modifiedCount === 1) {
      changed++;
      await live.publish({
        type: "status",
        serverId: _id.toHexString(),
        status: "offline",
        at: now.toISOString(),
      });
    }
  }
  return changed;
}
