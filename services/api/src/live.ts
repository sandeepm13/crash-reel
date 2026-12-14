import type { Server as HttpServer } from "node:http";
import { LIVE_CHANNEL_PATTERN, serverIdFromLiveChannel, serverRoom, v1 } from "@blackbox/shared";
import type { Logger } from "@blackbox/shared/server";
import { createAdapter } from "@socket.io/redis-adapter";
import type { Redis } from "ioredis";
import { ObjectId } from "mongodb";
import { Server, type Socket } from "socket.io";
import { readCookie, SESSION_COOKIE, verifySession, type SessionSettings } from "./session.js";
import type { Stores } from "./stores.js";

export const SOCKET_PATH = "/api/socket.io";
/** A browser tab watches a handful of servers; this stops one socket from joining thousands of rooms. */
const MAX_ROOMS_PER_SOCKET = 50;

export interface LiveDeps {
  httpServer: HttpServer;
  /** A connection used only to build the adapter's and the subscriber's duplicates. */
  redis: Redis;
  stores: Stores;
  session: SessionSettings;
  allowedOrigins: readonly string[];
  logger: Logger;
}

export interface Live {
  io: Server;
  close: () => Promise<void>;
}

type Ack = (result: { ok: true } | { ok: false; error: "not_found" | "invalid" | "too_many" }) => void;

declare module "socket.io" {
  interface SocketData {
    userId: ObjectId;
  }
}

async function authenticate(socket: Socket, deps: LiveDeps): Promise<void> {
  const token = readCookie(socket.handshake.headers.cookie, SESSION_COOKIE);
  const userId = token ? await verifySession(token, deps.session) : null;
  if (!userId || !/^[0-9a-f]{24}$/.test(userId)) throw new Error("unauthorized");
  const user = await deps.stores.users.findOne({ _id: new ObjectId(userId) }, { projection: { _id: 1 } });
  if (!user) throw new Error("unauthorized");
  socket.data.userId = user._id;
}

function handleRooms(socket: Socket, deps: LiveDeps): void {
  socket.on("subscribe", async (serverId: unknown, ack?: Ack) => {
    const reply: Ack = typeof ack === "function" ? ack : () => undefined;
    if (typeof serverId !== "string" || !/^[0-9a-f]{24}$/.test(serverId))
      return reply({ ok: false, error: "invalid" });
    if (socket.rooms.size > MAX_ROOMS_PER_SOCKET) return reply({ ok: false, error: "too_many" });
    // Same answer for "not yours" and "does not exist", like the HTTP routes.
    const owned = await deps.stores.servers.findOne(
      { _id: new ObjectId(serverId), userId: socket.data.userId },
      { projection: { _id: 1 } },
    );
    if (!owned) return reply({ ok: false, error: "not_found" });
    await socket.join(serverRoom(serverId));
    reply({ ok: true });
  });
  socket.on("unsubscribe", async (serverId: unknown, ack?: Ack) => {
    if (typeof serverId === "string") await socket.leave(serverRoom(serverId));
    if (typeof ack === "function") ack({ ok: true });
  });
}

/**
 * Socket.IO on /api/socket.io. The worker publishes every live event on Redis; each api replica
 * hears all of them and forwards to the sockets connected to *that* replica (io.local), because
 * the adapter would otherwise make every replica deliver every event once more.
 */
export function attachLive(deps: LiveDeps): Live {
  const pub = deps.redis.duplicate();
  const sub = deps.redis.duplicate();
  const events = deps.redis.duplicate();
  const io = new Server(deps.httpServer, {
    path: SOCKET_PATH,
    serveClient: false,
    cors: { origin: [...deps.allowedOrigins], credentials: true },
    // Cross-site WebSocket hijacking: a page on another site could open a socket with the user's cookie.
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      callback(null, origin === undefined || deps.allowedOrigins.includes(origin));
    },
    adapter: createAdapter(pub, sub),
  });

  io.use((socket, next) => {
    authenticate(socket, deps).then(
      () => next(),
      () => next(new Error("unauthorized")),
    );
  });
  io.on("connection", (socket) => handleRooms(socket, deps));

  events.on("pmessage", (_pattern: string, channel: string, message: string) => {
    const serverId = serverIdFromLiveChannel(channel);
    if (!serverId) return;
    try {
      const event = v1.LiveEventSchema.parse(JSON.parse(message));
      io.local.to(serverRoom(serverId)).emit(event.type, event);
    } catch (err) {
      deps.logger.warn({ err, channel }, "ignored a malformed live event");
    }
  });
  events.psubscribe(LIVE_CHANNEL_PATTERN).catch((err: unknown) => {
    deps.logger.error({ err }, "could not subscribe to live events");
  });

  return {
    io,
    close: async () => {
      await io.close();
      await Promise.all([pub, sub, events].map((c) => c.quit().catch(() => c.disconnect())));
    },
  };
}
