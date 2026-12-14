"use client";

import { Pause, Play, SkipBack } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { v1 } from "@blackbox/shared";
import { Button } from "@/components/ui";
import { TimeChart } from "@/components/ui/time-chart";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/format";
import {
  binLogs,
  findCrashLine,
  LOG_BIN_MS,
  lastIndexAtOrBefore,
  parseStartTime,
  scrubberText,
} from "@/lib/replay-math";
import { ProcessesPanel, ReplayLogs, type ReplayLog } from "./replay-panels";

const SPEEDS = [1, 4, 16] as const;
/** uPlot's y axis is 44 px wide and the chart has an 8 px right padding; the strips use the same gutters. */
const GUTTER = { left: 44, right: 8 };

const isoTime = (ms: number) => formatTime(new Date(ms).toISOString());

function Gutter({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn("absolute inset-y-0 overflow-hidden", className)}
      style={{ left: GUTTER.left, right: GUTTER.right }}
    >
      {children}
    </div>
  );
}

/** The part of a chart after the playhead is dimmed, so the chart "reveals" as time moves. */
function PlayheadOverlay({
  maskRef,
  crashFrac,
  hoverFrac,
}: {
  maskRef: (el: HTMLDivElement | null) => void;
  crashFrac: number;
  hoverFrac: number | null;
}) {
  return (
    <Gutter className="pointer-events-none">
      <div
        ref={maskRef}
        data-playhead-mask
        className="h-full w-full border-l-2 border-text bg-background/70 will-change-transform"
      />
      <div className="absolute inset-y-0 w-px bg-danger" style={{ left: `${crashFrac * 100}%` }} />
      {hoverFrac !== null ? (
        <div className="absolute inset-y-0 w-px bg-warn" style={{ left: `${hoverFrac * 100}%` }} />
      ) : null}
    </Gutter>
  );
}

export function Replay({
  replay,
  crashAt,
  startParam,
  hoverTime,
  seekRequest,
}: {
  replay: v1.Replay;
  /** ISO time of the crash. */
  crashAt: string;
  /** The raw ?t= value, if any. */
  startParam: string | null;
  /** A moment (ms) to mark, from hovering an evidence line. */
  hoverTime: number | null;
  /** Asks the playhead to jump to a time (ms); `n` makes repeated requests to the same time count. */
  seekRequest: { t: number; n: number } | null;
}) {
  const data = useMemo(() => {
    const metrics = replay.metrics.map((m) => ({ ...m, ms: Date.parse(m.t) }));
    const from = metrics[0]?.ms ?? Date.parse(replay.window.from);
    const to = metrics.at(-1)?.ms ?? Date.parse(replay.window.to);
    const logs: ReplayLog[] = replay.logs.map((l) => ({ ...l, t: Date.parse(l.t) }));
    const processes = replay.processes.map((p) => ({ ...p, ms: Date.parse(p.t) }));
    return { metrics, from, to: Math.max(to, from + 1000), logs, processes };
  }, [replay]);

  const crashMs = Date.parse(crashAt);
  const { from, to } = data;
  const span = to - from;
  const frac = useCallback((ms: number) => Math.min(1, Math.max(0, (ms - from) / span)), [from, span]);

  const times = useMemo(() => data.metrics.map((m) => Math.floor(m.ms / 1000)), [data.metrics]);
  const metricMs = useMemo(() => data.metrics.map((m) => m.ms), [data.metrics]);
  const logMs = useMemo(() => data.logs.map((l) => l.t), [data.logs]);
  const procMs = useMemo(() => data.processes.map((p) => p.ms), [data.processes]);
  const bins = useMemo(() => binLogs(data.logs, from, to), [data.logs, from, to]);
  const maxBin = Math.max(1, ...bins.map((b) => b.total));
  const crashIndex = useMemo(() => findCrashLine(data.logs, crashMs), [data.logs, crashMs]);

  const memSeries = useMemo(
    () => [{ label: "Memory", values: data.metrics.map((m) => m.memUsedPct), color: "#4aa8ff" }],
    [data.metrics],
  );
  const cpuSeries = useMemo(
    () => [{ label: "CPU", values: data.metrics.map((m) => m.cpu), color: "#ff6a1f" }],
    [data.metrics],
  );
  const diskSeries = useMemo(
    () => [{ label: "Disk", values: data.metrics.map((m) => m.diskUsedPct), color: "#9b8cff" }],
    [data.metrics],
  );

  // --- Playhead: lives in refs so a frame never re-renders React -----------------------------
  const startMs = useMemo(
    () => parseStartTime(startParam, Math.min(to, Math.max(from, crashMs)), from, to),
    [startParam, crashMs, from, to],
  );
  const head = useRef({ t: startMs, playing: false, speed: 1 as number, last: 0, raf: 0 });
  const masks = useRef(new Set<HTMLDivElement>());
  const thumb = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const flash = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [second, setSecond] = useState(Math.floor(startMs / 1000));
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);

  const maskRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      masks.current.add(el);
      el.style.transform = `translateX(${frac(head.current.t) * 100}%)`;
    },
    [frac],
  );

  const paint = useCallback(() => {
    const f = frac(head.current.t);
    for (const m of masks.current) {
      if (m.isConnected) m.style.transform = `translateX(${f * 100}%)`;
      else masks.current.delete(m);
    }
    if (thumb.current) thumb.current.style.transform = `translateX(${(f - 1) * 100}%)`;
    if (fill.current) fill.current.style.transform = `translateX(${(f - 1) * 100}%)`;
    if (clock.current) clock.current.textContent = isoTime(head.current.t);
    const s = Math.floor(head.current.t / 1000);
    setSecond((prev) => (prev === s ? prev : s));
  }, [frac]);

  const flashCrash = useCallback(() => {
    const el = flash.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.classList.remove("crash-flash");
    void el.offsetWidth;
    el.classList.add("crash-flash");
  }, []);

  const stop = useCallback(() => {
    cancelAnimationFrame(head.current.raf);
    head.current.playing = false;
    setPlaying(false);
  }, []);

  const seek = useCallback(
    (ms: number) => {
      head.current.t = Math.min(to, Math.max(from, ms));
      paint();
    },
    [from, to, paint],
  );

  const tick = useCallback(
    (now: number) => {
      const h = head.current;
      if (!h.playing) return;
      const before = h.t;
      h.t = Math.min(to, h.t + (now - h.last) * h.speed);
      h.last = now;
      if (before < crashMs && h.t >= crashMs) flashCrash();
      paint();
      if (h.t >= to) stop();
      else h.raf = requestAnimationFrame(tick);
    },
    [to, crashMs, paint, flashCrash, stop],
  );

  const play = useCallback(() => {
    const h = head.current;
    if (h.t >= to) h.t = from;
    h.playing = true;
    h.last = performance.now();
    setPlaying(true);
    h.raf = requestAnimationFrame(tick);
  }, [from, to, tick]);

  const toggle = useCallback(() => (head.current.playing ? stop() : play()), [play, stop]);

  useEffect(() => () => cancelAnimationFrame(head.current.raf), []);
  useEffect(() => {
    head.current.speed = speed;
  }, [speed]);
  useEffect(() => {
    if (seekRequest) seek(seekRequest.t);
  }, [seekRequest, seek]);
  useEffect(() => paint(), [paint]);

  // Space plays and pauses from anywhere on the page, unless a control already uses the key.
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.code !== "Space" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && el.closest("button, a, input, textarea, select, [role=slider], [contenteditable=true]"))
        return;
      e.preventDefault();
      toggle();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  function onSliderKey(e: KeyboardEvent) {
    const step = e.shiftKey ? 60_000 : 5000;
    const moves: Record<string, number> = {
      ArrowRight: step,
      ArrowUp: step,
      ArrowLeft: -step,
      ArrowDown: -step,
    };
    if (e.key in moves) {
      e.preventDefault();
      seek(head.current.t + moves[e.key]!);
    } else if (e.key === "Home") {
      e.preventDefault();
      seek(from);
    } else if (e.key === "End") {
      e.preventDefault();
      seek(to);
    } else if (e.code === "Space") {
      e.preventDefault();
      toggle();
    }
  }

  function seekFromPointer(e: PointerEvent) {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    seek(from + ((e.clientX - rect.left) / rect.width) * span);
  }

  // --- What the panels show for the current second -------------------------------------------
  const nowMs = second * 1000 + 999;
  const metricIdx = lastIndexAtOrBefore(metricMs, nowMs);
  const procIdx = lastIndexAtOrBefore(procMs, nowMs);
  const visibleLogs = lastIndexAtOrBefore(logMs, nowMs) + 1;
  const valueText = scrubberText(isoTime(second * 1000), data.metrics[metricIdx]?.memUsedPct);
  const highlight =
    hoverTime === null ? null : { from: hoverTime - LOG_BIN_MS / 2, to: hoverTime + LOG_BIN_MS / 2 };
  const hoverFrac = hoverTime === null ? null : frac(hoverTime);
  const crashFrac = frac(crashMs);

  const chart = (label: string, series: typeof memSeries) => (
    <div className="relative">
      <TimeChart label={label} times={times} series={series} height={104} yMax={100} unit="%" />
      <PlayheadOverlay maskRef={maskRef} crashFrac={crashFrac} hoverFrac={hoverFrac} />
    </div>
  );

  if (data.metrics.length < 2) {
    return (
      <p className="rounded-card border border-dashed border-border px-4 py-10 text-center text-sm text-text-muted">
        There is not enough recorded data around this incident to replay it.
      </p>
    );
  }

  return (
    <section aria-label="Replay of the last minutes before the crash" className="relative space-y-3">
      <div
        ref={flash}
        aria-hidden
        className="pointer-events-none absolute inset-0 z-10 rounded-card bg-danger opacity-0"
      />
      <div className="space-y-1">
        <p className="text-xs font-medium text-text-muted">Memory</p>
        {chart("Memory used during the replay", memSeries)}
        <p className="text-xs font-medium text-text-muted">CPU</p>
        {chart("CPU used during the replay", cpuSeries)}
        <p className="text-xs font-medium text-text-muted">Disk</p>
        {chart("Disk used during the replay", diskSeries)}
        <p className="text-xs font-medium text-text-muted">Log lines (red = errors)</p>
        <div className="relative h-8" aria-hidden>
          <Gutter>
            <div className="flex h-full items-end gap-px">
              {bins.map((b, i) => (
                <div
                  key={i}
                  className={cn("min-w-px flex-1", b.errors ? "bg-danger" : "bg-text-muted/60")}
                  style={{ height: `${b.total ? Math.max(12, (b.total / maxBin) * 100) : 0}%` }}
                />
              ))}
            </div>
          </Gutter>
          <PlayheadOverlay maskRef={maskRef} crashFrac={crashFrac} hoverFrac={hoverFrac} />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
          {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => seek(from)} aria-label="Back to the start">
          <SkipBack size={16} aria-hidden />
        </Button>
        <div role="group" aria-label="Playback speed" className="flex">
          {SPEEDS.map((s) => (
            <Button
              key={s}
              size="sm"
              variant={s === speed ? "secondary" : "ghost"}
              aria-pressed={s === speed}
              onClick={() => setSpeed(s)}
            >
              {s}x
            </Button>
          ))}
        </div>
        <span ref={clock} className="ml-auto font-mono text-sm tabular-nums" aria-hidden />
      </div>

      <div className="relative h-8" style={{ paddingLeft: GUTTER.left, paddingRight: GUTTER.right }}>
        <div
          ref={track}
          role="slider"
          tabIndex={0}
          aria-label="Replay position"
          aria-valuemin={0}
          aria-valuemax={Math.round(span / 1000)}
          aria-valuenow={Math.round((second * 1000 - from) / 1000)}
          aria-valuetext={valueText}
          onKeyDown={onSliderKey}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromPointer(e);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1) seekFromPointer(e);
          }}
          className="relative mt-3 h-2 cursor-pointer rounded-full bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
        >
          <div className="absolute inset-0 overflow-hidden rounded-full">
            <div ref={fill} className="h-full w-full bg-accent/70 will-change-transform" />
          </div>
          <div
            className="absolute inset-y-0 w-0.5 bg-danger"
            style={{ left: `${crashFrac * 100}%` }}
            title="Crash"
          />
          <div ref={thumb} className="absolute inset-0 will-change-transform">
            <div className="absolute right-0 top-1/2 size-4 -translate-y-1/2 translate-x-1/2 rounded-full border-2 border-background bg-text" />
          </div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {valueText}
      </p>
      <p className="text-xs text-text-muted">
        Space plays or pauses. Arrow keys move 5 seconds; with Shift, 1 minute.
      </p>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
        <ProcessesPanel top={data.processes[procIdx]?.top} />
        <ReplayLogs
          logs={data.logs}
          visibleCount={visibleLogs}
          crashIndex={crashIndex}
          highlight={highlight}
        />
      </div>
    </section>
  );
}
