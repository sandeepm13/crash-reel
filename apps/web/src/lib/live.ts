"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { io, type Socket } from "socket.io-client";
import { invalidateIncidents, keys } from "./api/hooks";
import { v1 } from "./api/http";

// Empty in the Docker images: the browser uses the address it is on, and Nginx sends
// /api/socket.io to the api. `npm run dev` has no Nginx, so it falls back to the api's port.
const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  (process.env.NODE_ENV === "development" ? "http://localhost:4000" : undefined);
const LIVE_EVENTS = ["metrics", "log", "status", "incident:new", "report:ready"] as const;
/** 10 minutes of 5-second points, plus a little slack. */
export const LIVE_POINTS_MAX = 130;
export const LIVE_LOGS_MAX = 500;

type Handler = (event: v1.LiveEvent) => void;

// One socket for the whole tab, shared by every component that watches a server.
let socket: Socket | null = null;
const handlers = new Map<string, Set<Handler>>();
let connected = false;
const statusListeners = new Set<() => void>();

function setConnected(value: boolean) {
  connected = value;
  statusListeners.forEach((l) => l());
}

function ensureSocket(): Socket {
  if (socket) return socket;
  const s = io(API_URL, {
    path: "/api/socket.io",
    withCredentials: true,
    // WebSocket only: no polling fallback means no cross-origin preflights, and the cookie rides the upgrade.
    transports: ["websocket"],
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15_000,
  });
  s.on("connect", () => {
    setConnected(true);
    // After a reconnect the server has forgotten our rooms.
    for (const id of handlers.keys()) s.emit("subscribe", id);
  });
  s.on("disconnect", () => setConnected(false));
  s.on("connect_error", () => setConnected(false));
  for (const type of LIVE_EVENTS) {
    s.on(type, (payload: unknown) => {
      const parsed = v1.LiveEventSchema.safeParse(payload);
      if (!parsed.success) return;
      handlers.get(parsed.data.serverId)?.forEach((h) => h(parsed.data));
    });
  }
  socket = s;
  return s;
}

/** Joins a server's room until the returned function is called. */
export function subscribeServer(serverId: string, handler: Handler): () => void {
  const s = ensureSocket();
  let set = handlers.get(serverId);
  if (!set) {
    set = new Set();
    handlers.set(serverId, set);
    if (s.connected) s.emit("subscribe", serverId);
  }
  set.add(handler);
  return () => {
    const current = handlers.get(serverId);
    if (!current) return;
    current.delete(handler);
    if (current.size === 0) {
      handlers.delete(serverId);
      if (socket?.connected) socket.emit("unsubscribe", serverId);
    }
    if (handlers.size === 0 && socket) {
      socket.disconnect();
      socket = null;
      setConnected(false);
    }
  };
}

/** True while the live connection is up. */
export function useLiveConnected(): boolean {
  return useSyncExternalStore(
    (cb) => {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    () => connected,
    () => false,
  );
}

// --- Cache merging ---------------------------------------------------------------------------

export const liveKeys = {
  points: (id: string) => ["live", "points", id] as const,
  logs: (id: string) => ["live", "logs", id] as const,
  tick: (id: string) => ["live", "tick", id] as const,
};

function patchServer(qc: QueryClient, id: string, patch: (s: v1.ServerSummary) => v1.ServerSummary) {
  qc.setQueryData<v1.ServerSummary[]>(keys.servers, (list) => list?.map((s) => (s.id === id ? patch(s) : s)));
  qc.setQueryData<v1.ServerDetail>(keys.server(id), (s) => (s ? { ...s, ...patch(s) } : s));
}

export function applyLiveEvent(qc: QueryClient, event: v1.LiveEvent) {
  const id = event.serverId;
  switch (event.type) {
    case "metrics": {
      const p = event.point;
      qc.setQueryData<v1.MetricPoint[]>(liveKeys.points(id), (old = []) =>
        [...old.filter((o) => o.t < p.t), p].slice(-LIVE_POINTS_MAX),
      );
      qc.setQueryData(liveKeys.tick(id), Date.now());
      patchServer(qc, id, (s) => ({
        ...s,
        status: "online",
        lastSeenAt: p.t,
        latest: {
          t: p.t,
          cpu: p.cpu,
          memUsedPct: p.memUsedPct,
          swapUsedPct: p.swapUsedPct,
          diskUsedPct: p.diskUsedPct,
          load1: p.load1,
        },
      }));
      break;
    }
    case "log":
      qc.setQueryData<v1.LogLine[]>(liveKeys.logs(id), (old = []) =>
        [...old, ...event.lines].slice(-LIVE_LOGS_MAX),
      );
      break;
    case "status":
      patchServer(qc, id, (s) => ({ ...s, status: event.status }));
      // A pending server just enrolled: the detail now has its discovered services.
      void qc.invalidateQueries({ queryKey: keys.server(id) });
      break;
    case "incident:new":
      invalidateIncidents(qc, event.incident.id);
      break;
    case "report:ready":
      qc.setQueryData<v1.IncidentDetail>(keys.incident(event.incidentId), (d) =>
        d ? { ...d, report: event.report } : d,
      );
      void qc.invalidateQueries({ queryKey: keys.incident(event.incidentId) });
      invalidateIncidents(qc);
      break;
  }
}

/** Watches one or more servers and merges their live events into the query cache. */
export function useLiveServers(serverIds: readonly string[]) {
  const qc = useQueryClient();
  const joined = serverIds.join(",");
  useEffect(() => {
    const ids = joined ? joined.split(",") : [];
    const offs = ids.map((id) => subscribeServer(id, (event) => applyLiveEvent(qc, event)));
    return () => offs.forEach((off) => off());
  }, [joined, qc]);
}

export const useLiveServer = (serverId: string) => useLiveServers([serverId]);

const EMPTY_POINTS: v1.MetricPoint[] = [];
const EMPTY_LOGS: v1.LogLine[] = [];

/** Points received live (last ~10 minutes). Re-renders when a new one arrives. */
export const useLivePoints = (id: string) =>
  useQuery({
    queryKey: liveKeys.points(id),
    queryFn: () => EMPTY_POINTS,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  }).data ?? EMPTY_POINTS;

export const useLiveLogs = (id: string) =>
  useQuery({
    queryKey: liveKeys.logs(id),
    queryFn: () => EMPTY_LOGS,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  }).data ?? EMPTY_LOGS;

/** Changes every time a batch arrives: use it as a React key to replay the heartbeat. */
export const useLiveTick = (id: string) =>
  useQuery({
    queryKey: liveKeys.tick(id),
    queryFn: () => 0,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  }).data ?? 0;
