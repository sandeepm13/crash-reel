"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { z } from "zod";
import { api, v1 } from "./http";

export type Range = "15m" | "1h" | "6h" | "24h" | "7d";
export const RANGES: { id: Range; label: string; ms: number }[] = [
  { id: "15m", label: "15 m", ms: 15 * 60_000 },
  { id: "1h", label: "1 h", ms: 3_600_000 },
  { id: "6h", label: "6 h", ms: 6 * 3_600_000 },
  { id: "24h", label: "24 h", ms: 24 * 3_600_000 },
  { id: "7d", label: "7 d", ms: 7 * 24 * 3_600_000 },
];

const ServersResponse = z.object({ servers: z.array(v1.ServerSummarySchema) });
const ChannelsResponse = z.object({ channels: z.array(v1.AlertChannelSchema) });
const RotateResponse = z.object({ enrollment: v1.EnrollmentSchema });
const ResolveResponse = z.object({ incident: v1.IncidentSchema });
const FeedbackResponse = z.object({ report: v1.ReportSchema });

export const keys = {
  me: ["me"] as const,
  servers: ["servers"] as const,
  server: (id: string) => ["server", id] as const,
  metrics: (id: string, range: Range) => ["metrics", id, range] as const,
  logs: (id: string, filters: object) => ["logs", id, filters] as const,
  logSources: (id: string) => ["log-sources", id] as const,
  serverIncidents: (id: string) => ["incidents", "server", id] as const,
  incidents: (status?: string) => ["incidents", "all", status ?? "any"] as const,
  incident: (id: string) => ["incident", id] as const,
  replay: (id: string) => ["replay", id] as const,
  channels: ["channels"] as const,
};

// --- Account ---------------------------------------------------------------------------------

export const useMe = () =>
  useQuery({ queryKey: keys.me, queryFn: () => api("/auth/me", v1.UserSchema), retry: false });

export function useAuth(kind: "login" | "signup") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: v1.SignupRequest | v1.LoginRequest) =>
      api(`/auth/${kind}`, v1.UserSchema, { method: "POST", body }),
    onSuccess: (user) => qc.setQueryData(keys.me, user),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api("/auth/logout", null, { method: "POST" }),
    onSuccess: () => {
      qc.clear();
      window.location.assign("/login");
    },
  });
}

export const useChangePassword = () =>
  useMutation({
    mutationFn: (body: v1.ChangePasswordRequest) => api("/auth/password", null, { method: "POST", body }),
  });

// --- Servers ---------------------------------------------------------------------------------

export const useServers = () =>
  useQuery({
    queryKey: keys.servers,
    queryFn: () => api("/servers", ServersResponse).then((r) => r.servers),
    // Live events keep it fresh; this is the safety net if the socket is down.
    refetchInterval: 30_000,
  });

export const useServer = (id: string, options: { poll?: boolean } = {}) =>
  useQuery({
    queryKey: keys.server(id),
    queryFn: () => api(`/servers/${id}`, v1.ServerDetailSchema),
    refetchInterval: options.poll ? 3000 : 30_000,
  });

export function useCreateServer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: v1.CreateServerRequest) =>
      api("/servers", v1.CreateServerResponseSchema, { method: "POST", body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.servers }),
  });
}

export function useDeleteServer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/servers/${id}`, null, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.servers }),
  });
}

export const useRotateKey = () =>
  useMutation({
    mutationFn: (id: string) =>
      api(`/servers/${id}/rotate-key`, RotateResponse, { method: "POST" }).then((r) => r.enrollment),
  });

// --- Data ------------------------------------------------------------------------------------

export function useMetrics(id: string, range: Range) {
  const ms = RANGES.find((r) => r.id === range)?.ms ?? 3_600_000;
  return useQuery({
    queryKey: keys.metrics(id, range),
    queryFn: () => {
      const to = new Date();
      return api(`/servers/${id}/metrics`, v1.MetricsResponseSchema, {
        query: { from: new Date(to.getTime() - ms).toISOString(), to: to.toISOString() },
      });
    },
    refetchInterval: range === "15m" ? 30_000 : 60_000,
  });
}

export interface LogFilters {
  source?: string;
  level?: v1.LogsQuery["level"];
  from?: string;
  to?: string;
  q?: string;
}

export function useLogs(id: string, filters: LogFilters) {
  return useInfiniteQuery({
    queryKey: keys.logs(id, filters),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api(`/servers/${id}/logs`, v1.LogsResponseSchema, {
        query: { ...filters, cursor: pageParam, limit: 100 },
      }),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export const useLogSources = (id: string) =>
  useQuery({
    queryKey: keys.logSources(id),
    queryFn: () => api(`/servers/${id}/log-sources`, v1.LogSourcesResponseSchema).then((r) => r.sources),
  });

// --- Incidents -------------------------------------------------------------------------------

export const useServerIncidents = (id: string) =>
  useQuery({
    queryKey: keys.serverIncidents(id),
    queryFn: () => api(`/servers/${id}/incidents`, v1.IncidentsResponseSchema).then((r) => r.incidents),
  });

export const useAllIncidents = (status?: "open" | "resolved") =>
  useQuery({
    queryKey: keys.incidents(status),
    queryFn: () =>
      api("/incidents", v1.AllIncidentsResponseSchema, { query: { status, limit: 50 } }).then(
        (r) => r.incidents,
      ),
  });

export const useIncident = (id: string) =>
  useQuery({
    queryKey: keys.incident(id),
    queryFn: () => api(`/incidents/${id}`, v1.IncidentDetailSchema),
    // While the AI is still writing, check now and then in case the live event is missed.
    refetchInterval: (query) => {
      const data = query.state.data;
      return data && !data.report && data.incident.status === "open" ? 8000 : false;
    },
  });

export const useReplay = (id: string) =>
  useQuery({
    queryKey: keys.replay(id),
    queryFn: () => api(`/incidents/${id}/replay`, v1.ReplaySchema),
    staleTime: Infinity,
  });

export function useResolveIncident(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api(`/incidents/${id}/resolve`, ResolveResponse, { method: "POST" }),
    onSuccess: () => invalidateIncidents(qc, id),
  });
}

export function useFeedback(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: v1.Feedback) =>
      api(`/incidents/${id}/feedback`, FeedbackResponse, { method: "POST", body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.incident(id) }),
  });
}

export function invalidateIncidents(qc: QueryClient, id?: string) {
  void qc.invalidateQueries({ queryKey: ["incidents"] });
  void qc.invalidateQueries({ queryKey: keys.servers });
  if (id) void qc.invalidateQueries({ queryKey: keys.incident(id) });
}

// --- Alert channels --------------------------------------------------------------------------

export const useChannels = () =>
  useQuery({
    queryKey: keys.channels,
    queryFn: () => api("/alert-channels", ChannelsResponse).then((r) => r.channels),
  });

export function useAddChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: v1.CreateAlertChannelRequest) =>
      api("/alert-channels", v1.AlertChannelSchema, { method: "POST", body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.channels }),
  });
}

export function useDeleteChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/alert-channels/${id}`, null, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.channels }),
  });
}

export const useTestChannel = () =>
  useMutation({ mutationFn: (id: string) => api(`/alert-channels/${id}/test`, null, { method: "POST" }) });
