"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef, useState } from "react";
import { v1 } from "@/lib/api/http";
import { Button, EmptyState, Skeleton } from "@/components/ui";
import { useLogs, useLogSources } from "@/lib/api/hooks";
import { formatTime } from "@/lib/format";
import { useLiveLogs } from "@/lib/live";
import { ErrorState } from "./query-state";

const LEVEL_COLOR: Record<v1.LogLevel, string> = {
  debug: "text-text-muted",
  info: "text-text",
  warn: "text-warn",
  error: "text-danger",
  fatal: "text-danger font-semibold",
};

interface Row {
  key: string;
  t: string;
  source: string;
  level: v1.LogLevel;
  line: string;
}

const selectClass = "h-9 rounded-control border border-border bg-surface-1 px-2 text-sm text-text";

export function LogsPanel({ id }: { id: string }) {
  const [source, setSource] = useState("");
  const [level, setLevel] = useState<v1.LogLevel | "">("");
  const [q, setQ] = useState("");
  const [tail, setTail] = useState(true);
  const filters = useMemo(
    () => ({ source: source || undefined, level: level || undefined, q: q.trim() || undefined }),
    [source, level, q],
  );
  const sources = useLogSources(id);
  const logs = useLogs(id, filters);
  const live = useLiveLogs(id);
  const scroller = useRef<HTMLDivElement>(null);

  const rows = useMemo<Row[]>(() => {
    // The API returns newest first; show oldest first so a tail reads like a terminal.
    const stored = (logs.data?.pages.flatMap((p) => p.lines) ?? [])
      .map((l) => ({ ...l, key: l.id }))
      .reverse();
    const newest = stored.at(-1)?.t ?? "";
    const needle = q.trim().toLowerCase();
    const liveRows = tail
      ? live
          .filter((l) => l.t > newest)
          .filter((l) => !source || l.source === source)
          .filter((l) => !level || v1.LOG_LEVELS.indexOf(l.level) >= v1.LOG_LEVELS.indexOf(level))
          .filter((l) => !needle || l.line.toLowerCase().includes(needle))
          .map((l, i) => ({ ...l, key: `live-${l.t}-${i}` }))
      : [];
    return [...stored, ...liveRows];
  }, [logs.data, live, tail, source, level, q]);

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 24,
    overscan: 20,
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="log-source">
          Log source
        </label>
        <select
          id="log-source"
          className={selectClass}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="">All sources</option>
          {(sources.data ?? []).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="log-level">
          Minimum level
        </label>
        <select
          id="log-level"
          className={selectClass}
          value={level}
          onChange={(e) => setLevel(e.target.value as v1.LogLevel | "")}
        >
          <option value="">All levels</option>
          {v1.LOG_LEVELS.map((l) => (
            <option key={l} value={l}>
              {l} and above
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="log-search">
          Search logs
        </label>
        <input
          id="log-search"
          data-search-focus
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search text…"
          className={`${selectClass} min-w-48 flex-1 placeholder:text-text-muted`}
        />
        <Button
          size="sm"
          variant={tail ? "secondary" : "ghost"}
          aria-pressed={tail}
          onClick={() => setTail((t) => !t)}
        >
          {tail ? "Live tail on" : "Live tail off"}
        </Button>
      </div>

      {logs.isPending ? (
        <Skeleton className="h-80 w-full" />
      ) : logs.isError ? (
        <ErrorState error={logs.error} retry={() => void logs.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No log lines"
          description="Nothing matches these filters yet. New lines appear here as they are written."
        />
      ) : (
        <>
          {logs.hasNextPage ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void logs.fetchNextPage()}
              disabled={logs.isFetchingNextPage}
            >
              {logs.isFetchingNextPage ? "Loading…" : "Load older lines"}
            </Button>
          ) : null}
          <div
            ref={scroller}
            role="log"
            aria-label="Log lines"
            tabIndex={0}
            className="h-96 overflow-auto rounded-card border border-border bg-surface-1 font-mono text-xs"
          >
            <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
              {virtual.getVirtualItems().map((v) => {
                const r = rows[v.index]!;
                return (
                  <div
                    key={r.key}
                    className="absolute left-0 flex w-full gap-3 whitespace-pre px-3 leading-6"
                    style={{ transform: `translateY(${v.start}px)`, height: v.size }}
                  >
                    <span className="shrink-0 text-text-muted">{formatTime(r.t)}</span>
                    <span className="w-28 shrink-0 truncate text-text-muted">{r.source}</span>
                    <span className={LEVEL_COLOR[r.level]}>{r.line}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
