"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef, useState } from "react";
import type { v1 } from "@blackbox/shared";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/format";

export interface ReplayLog {
  t: number;
  source: string;
  level: v1.LogLevel;
  line: string;
}

const LEVEL_COLOR: Record<v1.LogLevel, string> = {
  debug: "text-text-muted",
  info: "text-text",
  warn: "text-warn",
  error: "text-danger",
  fatal: "text-danger font-semibold",
};

/** The five busiest processes at the playhead, as bars that grow and shrink. */
export function ProcessesPanel({ top }: { top: v1.TopProcess[] | undefined }) {
  const rows = (top ?? []).slice(0, 5);
  const max = Math.max(1, ...rows.map((p) => p.memMb));
  return (
    <section aria-label="Processes at this moment">
      <h3 className="mb-2 text-sm font-medium text-text-muted">Processes at this second</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-text-muted">No process data for this moment.</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((p) => (
            <li key={`${p.name}-${p.pid}`} className="text-xs">
              <div className="flex justify-between gap-2">
                <span className="truncate font-mono">{p.name}</span>
                <span className="shrink-0 text-text-muted">
                  {Math.round(p.memMb)} MB · {p.cpu.toFixed(0)}% CPU
                </span>
              </div>
              <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full w-full origin-left rounded-full bg-accent transition-transform duration-300 ease-bb"
                  style={{ transform: `scaleX(${p.memMb / max})` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Log lines up to the playhead. Only visible rows are rendered; it follows the end unless scrolled up. */
export function ReplayLogs({
  logs,
  visibleCount,
  crashIndex,
  highlight,
}: {
  logs: readonly ReplayLog[];
  visibleCount: number;
  crashIndex: number;
  /** Lines within this range (ms) are marked, for the evidence hover. */
  highlight: { from: number; to: number } | null;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const virtual = useVirtualizer({
    count: visibleCount,
    getScrollElement: () => scroller.current,
    estimateSize: () => 22,
    overscan: 12,
  });

  useEffect(() => {
    if (following && visibleCount > 0) virtual.scrollToIndex(visibleCount - 1, { align: "end" });
  }, [following, visibleCount, virtual]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 30);
  }

  return (
    <section aria-label="Logs at this moment" className="relative">
      <h3 className="mb-2 text-sm font-medium text-text-muted">Logs</h3>
      <div
        ref={scroller}
        onScroll={onScroll}
        tabIndex={0}
        role="log"
        aria-label="Log lines up to the playhead"
        className="h-56 overflow-auto rounded-control border border-border bg-surface-1 font-mono text-xs"
      >
        {visibleCount === 0 ? (
          <p className="p-3 text-text-muted">No log lines before this moment.</p>
        ) : (
          <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
            {virtual.getVirtualItems().map((v) => {
              const l = logs[v.index]!;
              const marked = highlight && l.t >= highlight.from && l.t <= highlight.to;
              return (
                <div
                  key={v.index}
                  data-crash-line={v.index === crashIndex ? "true" : undefined}
                  className={cn(
                    "absolute left-0 flex w-full gap-3 whitespace-pre px-3 leading-[22px]",
                    v.index === crashIndex && "bg-danger/20",
                    marked && "bg-warn/15",
                  )}
                  style={{ transform: `translateY(${v.start}px)`, height: v.size }}
                >
                  <span className="shrink-0 text-text-muted">{formatTime(new Date(l.t).toISOString())}</span>
                  <span className={LEVEL_COLOR[l.level]}>{l.line}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {!following ? (
        <button
          type="button"
          onClick={() => setFollowing(true)}
          className="absolute bottom-3 right-3 rounded-full bg-accent px-3 py-1 text-xs font-medium text-[#1a0a00]"
        >
          Jump to latest
        </button>
      ) : null}
    </section>
  );
}
