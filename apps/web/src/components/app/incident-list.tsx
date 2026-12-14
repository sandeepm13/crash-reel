"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import type { v1 } from "@blackbox/shared";
import { Badge, EmptyState, Skeleton } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { ErrorState } from "./query-state";

export const SEVERITY_TONE = { critical: "danger", warning: "warn", info: "info" } as const;

export function IncidentRows({
  query,
  showServer = true,
}: {
  query: {
    data?: (v1.Incident & { serverName?: string })[];
    isPending: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  showServer?: boolean;
}) {
  if (query.isPending) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading incidents">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  }
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  if (!query.data?.length) {
    return (
      <EmptyState
        icon={<CheckCircle2 size={28} aria-hidden />}
        title="Nothing has broken"
        description="When a server crashes or runs out of something, it shows up here with a plain-English report."
      />
    );
  }
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-surface-1">
      {query.data.map((i) => (
        <li key={i.id}>
          <Link
            href={`/app/incidents/${i.id}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2"
          >
            <Badge tone={SEVERITY_TONE[i.severity]}>{i.severity}</Badge>
            <span className="min-w-0 flex-1 truncate font-medium">{i.title}</span>
            {showServer && i.serverName ? (
              <span className="text-sm text-text-muted">{i.serverName}</span>
            ) : null}
            <Badge tone={i.status === "open" ? "warn" : "ok"}>{i.status === "open" ? "Open" : "Fixed"}</Badge>
            <time dateTime={i.startedAt} className="text-sm text-text-muted">
              {formatDateTime(i.startedAt)}
            </time>
          </Link>
        </li>
      ))}
    </ul>
  );
}
