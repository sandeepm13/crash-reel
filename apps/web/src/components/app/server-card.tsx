"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { v1 } from "@blackbox/shared";
import { Badge, Card, NumberTicker, Sparkline, StatusDot, type Status } from "@/components/ui";
import { useMetrics } from "@/lib/api/hooks";
import { timeAgo } from "@/lib/format";
import { useLivePoints, useLiveTick } from "@/lib/live";
import { recentMemory } from "@/lib/server-series";

const STATUS: Record<v1.ServerSummary["status"], { dot: Status; text: string }> = {
  online: { dot: "ok", text: "Online" },
  offline: { dot: "danger", text: "Offline" },
  pending: { dot: "warn", text: "Waiting to connect" },
};

function Stat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div>
      <p className="text-xs text-text-muted">{label}</p>
      <p className="text-xl font-semibold">
        {value === undefined ? "–" : <NumberTicker value={value} suffix="%" />}
      </p>
    </div>
  );
}

export function ServerCard({ server }: { server: v1.ServerSummary }) {
  const live = useLivePoints(server.id);
  const tick = useLiveTick(server.id);
  const seed = useMetrics(server.id, "15m");
  const values = useMemo(() => recentMemory(seed.data?.points, live), [seed.data, live]);
  const state = STATUS[server.status];

  return (
    <Link href={`/app/servers/${server.id}`} className="group block rounded-card">
      <Card className="h-full transition-transform duration-150 ease-bb group-hover:-translate-y-0.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate font-semibold">{server.name}</h3>
            <p className="mt-0.5 flex items-center gap-2 text-xs text-text-muted">
              {/* Remounted on every batch, so the ring replays once per heartbeat. */}
              <StatusDot
                key={tick}
                status={state.dot}
                pulse={tick && server.status === "online" ? "once" : false}
                label={state.text}
              />
              {state.text}
              {server.status !== "pending" ? <span>· {timeAgo(server.lastSeenAt)}</span> : null}
            </p>
          </div>
          {server.openIncidents > 0 ? (
            <Badge tone="danger">
              {server.openIncidents} open {server.openIncidents === 1 ? "incident" : "incidents"}
            </Badge>
          ) : null}
        </div>
        {server.status === "pending" ? (
          <p className="mt-6 text-sm text-text-muted">
            Run the install command on this server to start recording.
          </p>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <Stat label="CPU" value={server.latest?.cpu} />
              <Stat label="Memory" value={server.latest?.memUsedPct} />
              <Stat label="Disk" value={server.latest?.diskUsedPct} />
            </div>
            <Sparkline
              values={values}
              max={100}
              height={44}
              className="mt-3"
              label={`Memory use of ${server.name} over the last 10 minutes`}
            />
          </>
        )}
      </Card>
    </Link>
  );
}
