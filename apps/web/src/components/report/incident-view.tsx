"use client";

import { AlertTriangle, CheckCircle2, Link2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Skeleton, useToast } from "@/components/ui";
import { ErrorState } from "@/components/app/query-state";
import { SEVERITY_TONE } from "@/components/app/incident-list";
import { Replay } from "@/components/replay/replay";
import { useIncident, useReplay, useResolveIncident } from "@/lib/api/hooks";
import { formatDateTime } from "@/lib/format";
import { useLiveServer } from "@/lib/live";
import { Analysing, confidenceText, FeedbackForm, RawEvidence, ReportBody } from "./report-sections";

function ReplayArea({
  id,
  crashAt,
  hoverTime,
  seekRequest,
}: {
  id: string;
  crashAt: string;
  hoverTime: number | null;
  seekRequest: { t: number; n: number } | null;
}) {
  const replay = useReplay(id);
  const params = useSearchParams();
  if (replay.isPending) return <Skeleton className="h-96 w-full" />;
  if (replay.isError)
    return (
      <ErrorState
        error={replay.error}
        retry={() => void replay.refetch()}
        title="We couldn't load the replay"
      />
    );
  return (
    <Replay
      replay={replay.data}
      crashAt={crashAt}
      startParam={params.get("t")}
      hoverTime={hoverTime}
      seekRequest={seekRequest}
    />
  );
}

export function IncidentView({ id }: { id: string }) {
  const detail = useIncident(id);
  const resolve = useResolveIncident(id);
  const toast = useToast();
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ t: number; n: number } | null>(null);
  // Joining the server's room is what delivers report:ready while the AI is still writing.
  useLiveServer(detail.data?.incident.serverId ?? "");

  if (detail.isError) {
    return (
      <ErrorState
        error={detail.error}
        retry={() => void detail.refetch()}
        title="We couldn't find this incident"
      />
    );
  }
  if (!detail.data) {
    return (
      <div aria-busy="true" aria-label="Loading incident" className="space-y-4">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const { incident, report, evidence, serverName } = detail.data;
  const crashAt = evidence?.crash.at ?? incident.startedAt;
  const target = evidence?.crash.target;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast("Link copied.", "ok");
    } catch {
      toast("Could not copy. Copy the address from your browser instead.", "warn");
    }
  }

  return (
    <>
      <div className="mb-6">
        <Link href="/app/incidents" className="text-sm text-text-muted hover:text-text">
          ← Incidents
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{incident.title}</h1>
          <Badge tone={SEVERITY_TONE[incident.severity]}>{incident.severity}</Badge>
          <Badge tone={incident.status === "open" ? "warn" : "ok"}>
            {incident.status === "open" ? "Open" : "Fixed"}
          </Badge>
          {report ? <Badge tone="info">{confidenceText(report)}</Badge> : null}
        </div>
        <p className="mt-1 text-sm text-text-muted">
          {serverName}
          {target ? ` · ${target}` : ""} · {formatDateTime(crashAt)}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {incident.status === "open" ? (
            <Button
              size="sm"
              onClick={() =>
                resolve.mutate(undefined, {
                  onSuccess: () => toast("Marked as fixed.", "ok"),
                  onError: () => toast("Could not update the incident.", "danger"),
                })
              }
              disabled={resolve.isPending}
            >
              <CheckCircle2 size={14} aria-hidden /> Mark fixed
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" onClick={() => void copyLink()}>
            <Link2 size={14} aria-hidden /> Copy link
          </Button>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <article aria-label="Incident report" className="min-w-0">
          {report ? (
            <>
              <ReportBody
                report={report}
                onHoverEvidence={setHoverTime}
                onSeek={(t) => setSeekRequest((prev) => ({ t, n: (prev?.n ?? 0) + 1 }))}
              />
              {evidence ? <RawEvidence evidence={evidence} /> : null}
              <FeedbackForm incidentId={id} existing={report.feedback} />
            </>
          ) : incident.status === "open" ? (
            <Analysing />
          ) : (
            <p className="flex items-center gap-2 text-text-muted">
              <AlertTriangle size={16} aria-hidden /> No report was written for this incident.
            </p>
          )}
        </article>
        <div className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-text-muted">Replay</h2>
          <ReplayArea id={id} crashAt={crashAt} hoverTime={hoverTime} seekRequest={seekRequest} />
        </div>
      </div>
    </>
  );
}
