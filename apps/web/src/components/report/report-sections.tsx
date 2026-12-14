"use client";

import { motion, useReducedMotion } from "motion/react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useState } from "react";
import type { v1 } from "@blackbox/shared";
import { Badge, Button, CommandChip, Skeleton, useToast } from "@/components/ui";
import { ApiError } from "@/lib/api/http";
import { useFeedback } from "@/lib/api/hooks";
import { formatTime } from "@/lib/format";
import { duration, ease } from "@/lib/motion";

const SOURCE_LABEL: Record<string, string> = {
  what_died: "What died",
  kernel_log: "Kernel log",
  memory: "Memory check",
  disk: "Disk check",
  inodes: "Inode check",
  cpu_load: "CPU load",
  service_logs: "Service log",
  recent_changes: "Recent changes",
  config_check: "Config check",
  ports: "Ports",
  network: "Network",
  certificates: "Certificates",
  auth_log: "Login log",
  clock: "Clock",
  metrics: "Metrics",
  logs: "Logs",
};

export const sourceLabel = (source: string) => SOURCE_LABEL[source] ?? source;

export function confidenceText(report: Pick<v1.Report, "source" | "confidence">): string {
  const who = report.source === "rule" ? "Rule match" : "AI explanation";
  return `${who}, ${report.confidence} confidence`;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-text-muted">{title}</h2>
      {children}
    </section>
  );
}

/** Shown while the AI is still writing. */
export function Analysing() {
  return (
    <div role="status" aria-live="polite" className="space-y-4" data-testid="analysing">
      <p className="text-lg font-medium">Analysing the evidence…</p>
      <p className="text-sm text-text-muted">
        No ready-made rule matched, so an assistant is reading the evidence. This usually takes under a minute
        and appears here by itself.
      </p>
      <Skeleton className="h-8 w-3/4" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}

export function ReportBody({
  report,
  onHoverEvidence,
  onSeek,
}: {
  report: v1.Report;
  /** Called with the evidence line's time (ms), or null when the pointer leaves. */
  onHoverEvidence: (t: number | null) => void;
  onSeek: (t: number) => void;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: duration.slow, ease }}
    >
      <Section title="What happened">
        <p className="text-2xl font-semibold leading-snug">{report.whatHappened}</p>
      </Section>

      <Section title="Why">
        <div className="space-y-2">
          {report.why.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </div>
        {report.evidenceLines.length > 0 ? (
          <ul className="mt-4 space-y-2" aria-label="Evidence">
            {report.evidenceLines.map((line, i) => {
              const at = line.t ? Date.parse(line.t) : null;
              const inner = (
                <>
                  <span className="mb-1 block text-xs font-medium text-text-muted">
                    {sourceLabel(line.source)}
                    {line.t ? ` · ${formatTime(line.t)}` : ""}
                  </span>
                  <span className="block break-words font-mono text-xs">“{line.text}”</span>
                </>
              );
              const cls =
                "block w-full rounded-control border border-border bg-surface-1 px-3 py-2 text-left";
              return (
                <li key={i}>
                  {at !== null ? (
                    <button
                      type="button"
                      className={`${cls} hover:border-warn focus-visible:border-warn`}
                      onMouseEnter={() => onHoverEvidence(at)}
                      onMouseLeave={() => onHoverEvidence(null)}
                      onFocus={() => onHoverEvidence(at)}
                      onBlur={() => onHoverEvidence(null)}
                      onClick={() => onSeek(at)}
                      title="Show this moment in the replay"
                    >
                      {inner}
                    </button>
                  ) : (
                    <div className={cls}>{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </Section>

      <Section title="Fix it now">
        <ol className="space-y-4">
          {report.fixNow.map((step, i) => (
            <li key={i} className="flex gap-3">
              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-semibold text-accent">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p>{step.text}</p>
                {step.command ? <CommandChip className="mt-2" command={step.command} /> : null}
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Prevent it">
        <p>{report.prevent}</p>
      </Section>
    </motion.div>
  );
}

export function RawEvidence({ evidence }: { evidence: v1.EvidenceBundle }) {
  return (
    <Section title="Raw evidence">
      <details className="group rounded-card border border-border bg-surface-1">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium">
          Show everything the agent collected ({evidence.checks.length} checks)
        </summary>
        <ul className="divide-y divide-border border-t border-border">
          {evidence.checks.map((c) => (
            <li key={c.id} className="space-y-2 px-4 py-3">
              <div className="flex items-center gap-2">
                <Badge tone={c.ok ? "ok" : "danger"}>{c.ok ? "ok" : "problem"}</Badge>
                <span className="font-medium">{sourceLabel(c.id)}</span>
              </div>
              {c.error ? <p className="text-sm text-danger">{c.error}</p> : null}
              {Object.keys(c.facts).length ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs">
                  {Object.entries(c.facts).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-text-muted">{k}</dt>
                      <dd className="break-words font-mono">{String(v)}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {c.raw ? (
                <pre className="max-h-48 overflow-auto rounded bg-background p-2 font-mono text-xs">
                  {c.raw}
                </pre>
              ) : null}
            </li>
          ))}
        </ul>
      </details>
    </Section>
  );
}

export function FeedbackForm({
  incidentId,
  existing,
}: {
  incidentId: string;
  existing: v1.Report["feedback"];
}) {
  const feedback = useFeedback(incidentId);
  const toast = useToast();
  const [helpful, setHelpful] = useState<boolean>();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string>();
  const done = existing ?? (feedback.isSuccess ? { helpful: helpful ?? true } : undefined);

  function send() {
    if (helpful === undefined) return;
    setError(undefined);
    feedback.mutate(
      { helpful, ...(comment.trim() ? { comment: comment.trim() } : {}) },
      {
        onSuccess: () => toast("Thanks for the feedback.", "ok"),
        onError: (e) => setError(e instanceof ApiError ? e.message : "Could not send your feedback."),
      },
    );
  }

  return (
    <Section title="Feedback">
      {done ? (
        <p role="status">Thanks. You said this explanation was {done.helpful ? "correct" : "not correct"}.</p>
      ) : (
        <div className="space-y-3">
          <p id="feedback-q" className="font-medium">
            Was this explanation correct?
          </p>
          <div role="group" aria-labelledby="feedback-q" className="flex gap-2">
            <Button
              variant={helpful === true ? "primary" : "secondary"}
              size="sm"
              aria-pressed={helpful === true}
              onClick={() => setHelpful(true)}
            >
              <ThumbsUp size={14} aria-hidden /> Yes
            </Button>
            <Button
              variant={helpful === false ? "primary" : "secondary"}
              size="sm"
              aria-pressed={helpful === false}
              onClick={() => setHelpful(false)}
            >
              <ThumbsDown size={14} aria-hidden /> No
            </Button>
          </div>
          {helpful !== undefined ? (
            <>
              <label htmlFor="feedback-comment" className="sr-only">
                Optional comment
              </label>
              <textarea
                id="feedback-comment"
                value={comment}
                maxLength={2000}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Anything we got wrong or missed? (optional)"
                rows={3}
                className="w-full rounded-control border border-border bg-surface-1 px-3 py-2 text-sm placeholder:text-text-muted"
              />
              <p role="alert" className="min-h-5 text-sm text-danger">
                {error}
              </p>
              <Button size="sm" onClick={send} disabled={feedback.isPending}>
                {feedback.isPending ? "Sending…" : "Send feedback"}
              </Button>
            </>
          ) : null}
        </div>
      )}
    </Section>
  );
}
