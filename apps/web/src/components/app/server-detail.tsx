"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  StatusDot,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  type Status,
} from "@/components/ui";
import { TimeChart } from "@/components/ui/time-chart";
import { RANGES, useMetrics, useServer, useServerIncidents, type Range } from "@/lib/api/hooks";
import { timeAgo } from "@/lib/format";
import { useLiveConnected, useLivePoints, useLiveServer } from "@/lib/live";
import { toChartData } from "@/lib/server-series";
import { ErrorState } from "./query-state";
import { IncidentRows } from "./incident-list";
import { LogsPanel } from "./logs-panel";
import { ServicesPanel } from "./services-panel";
import { ServerSettings } from "./server-settings";

const DOT: Record<string, { dot: Status; text: string }> = {
  online: { dot: "ok", text: "Online" },
  offline: { dot: "danger", text: "Offline" },
  pending: { dot: "warn", text: "Waiting to connect" },
};

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <h3 className="mb-2 text-sm font-medium text-text-muted">{title}</h3>
      {children}
    </Card>
  );
}

function Overview({ id }: { id: string }) {
  const [range, setRange] = useState<Range>("1h");
  const metrics = useMetrics(id, range);
  const live = useLivePoints(id);
  const incidents = useServerIncidents(id);
  const data = useMemo(
    () => toChartData(metrics.data?.points, range === "15m" ? live : []),
    [metrics.data, live, range],
  );
  const markers = (incidents.data ?? []).map((i) => ({
    t: Math.floor(Date.parse(i.startedAt) / 1000),
    label: i.title,
    href: `/app/incidents/${i.id}`,
    tone: i.severity === "critical" ? ("danger" as const) : ("warn" as const),
  }));

  if (metrics.isError) return <ErrorState error={metrics.error} retry={() => void metrics.refetch()} />;

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Time range" className="flex gap-1">
        {RANGES.map((r) => (
          <Button
            key={r.id}
            size="sm"
            variant={r.id === range ? "secondary" : "ghost"}
            aria-pressed={r.id === range}
            onClick={() => setRange(r.id)}
          >
            {r.label}
          </Button>
        ))}
      </div>
      {metrics.data && data.times.length === 0 ? (
        <p className="rounded-card border border-dashed border-border px-4 py-10 text-center text-sm text-text-muted">
          No data in this time range yet.
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard title="CPU">
            <TimeChart
              label="CPU usage"
              times={data.times}
              unit="%"
              yMax={100}
              markers={markers}
              series={[{ label: "CPU", values: data.cpu, color: "#ff6a1f" }]}
            />
          </ChartCard>
          <ChartCard title="Memory and swap">
            <TimeChart
              label="Memory usage"
              times={data.times}
              unit="%"
              yMax={100}
              markers={markers}
              series={[
                { label: "Memory", values: data.mem, color: "#4aa8ff" },
                { label: "Swap", values: data.swap, color: "#f5b942" },
              ]}
            />
          </ChartCard>
          <ChartCard title="Disk used">
            <TimeChart
              label="Disk usage"
              times={data.times}
              unit="%"
              yMax={100}
              markers={markers}
              series={[{ label: "Disk", values: data.disk, color: "#9b8cff" }]}
            />
          </ChartCard>
          <ChartCard title="Network (KB/s)">
            <TimeChart
              label="Network traffic"
              times={data.times}
              markers={markers}
              series={[
                { label: "In", values: data.netIn, color: "#3ecf8e" },
                { label: "Out", values: data.netOut, color: "#ff6a1f" },
              ]}
            />
          </ChartCard>
        </div>
      )}
    </div>
  );
}

export function ServerDetail({ id }: { id: string }) {
  const server = useServer(id);
  useLiveServer(id);
  const connected = useLiveConnected();
  const incidents = useServerIncidents(id);

  if (server.isError)
    return (
      <ErrorState
        error={server.error}
        retry={() => void server.refetch()}
        title="We couldn't find this server"
      />
    );
  if (!server.data)
    return (
      <div
        className="h-64 animate-pulse rounded-card bg-surface-1"
        aria-busy="true"
        aria-label="Loading server"
      />
    );

  const s = server.data;
  const state = DOT[s.status] ?? DOT.pending!;
  const open = (incidents.data ?? []).filter((i) => i.status === "open").length;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Link href="/app/servers" className="text-sm text-text-muted hover:text-text">
          ← Servers
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{s.name}</h1>
        <span className="flex items-center gap-1.5 text-sm">
          <StatusDot status={state.dot} label={state.text} /> {state.text}
        </span>
        <span className="text-sm text-text-muted">seen {timeAgo(s.lastSeenAt)}</span>
        <Badge tone={connected ? "ok" : "neutral"}>{connected ? "Live" : "Reconnecting…"}</Badge>
      </div>
      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="services">Services</TabsTrigger>
          <TabsTrigger value="logs">Logs</TabsTrigger>
          <TabsTrigger value="incidents">Incidents{open ? ` (${open})` : ""}</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <Overview id={id} />
        </TabsContent>
        <TabsContent value="services">
          <ServicesPanel detail={s} />
        </TabsContent>
        <TabsContent value="logs">
          <LogsPanel id={id} />
        </TabsContent>
        <TabsContent value="incidents">
          <IncidentRows query={incidents} showServer={false} />
        </TabsContent>
        <TabsContent value="settings">
          <ServerSettings server={s} />
        </TabsContent>
      </Tabs>
    </>
  );
}
