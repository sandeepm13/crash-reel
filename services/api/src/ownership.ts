import { AppError } from "@blackbox/shared";
import type { IncidentDoc, ServerDoc } from "@blackbox/shared/server";
import { ObjectId } from "mongodb";
import type { Stores } from "./stores.js";

const notFound = (): AppError => new AppError("not_found", "Not found.", 404);

/** A malformed id and someone else's id look the same as a missing one: 404, so ids can't be probed. */
export function parseId(value: unknown): ObjectId {
  if (typeof value !== "string" || !/^[0-9a-f]{24}$/.test(value)) throw notFound();
  return new ObjectId(value);
}

export async function ownedServer(stores: Stores, userId: ObjectId, id: unknown): Promise<ServerDoc> {
  const server = await stores.servers.findOne({ _id: parseId(id), userId });
  if (!server) throw notFound();
  return server;
}

/** Incidents have no owner of their own: they belong to whoever owns the server. */
export async function ownedIncident(
  stores: Stores,
  userId: ObjectId,
  id: unknown,
): Promise<{ incident: IncidentDoc; server: ServerDoc }> {
  const incident = await stores.incidents.findOne({ _id: parseId(id) });
  if (!incident) throw notFound();
  const server = await stores.servers.findOne({ _id: incident.serverId, userId });
  if (!server) throw notFound();
  return { incident, server };
}
