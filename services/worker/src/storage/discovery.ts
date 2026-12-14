import { COLLECTIONS, type DiscoveryJobData, type ServerDoc } from "@blackbox/shared/server";
import { ObjectId, type Db } from "mongodb";

/** Keeps only the latest inventory: it describes the server now, not its history. */
export async function saveDiscovery(db: Db, discovery: DiscoveryJobData): Promise<void> {
  const { services, containers, ports, software } = discovery;
  const at = new Date(discovery.sentAt);
  await db.collection<ServerDoc>(COLLECTIONS.servers).updateOne(
    // Ignore an older report that arrives after a newer one (retries can reorder).
    {
      _id: new ObjectId(discovery.serverId),
      $or: [{ discovered: { $exists: false } }, { "discovered.at": { $lte: at } }],
    },
    { $set: { discovered: { services, containers, ports, software, at } } },
  );
}
