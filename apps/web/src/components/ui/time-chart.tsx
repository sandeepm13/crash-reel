"use client";

import "uplot/dist/uPlot.min.css";
import { useEffect, useRef, useState } from "react";
import type uPlot from "uplot";
import { cn } from "@/lib/cn";

export interface ChartSeries {
  label: string;
  /** One value per timestamp; null leaves a gap. */
  values: readonly (number | null)[];
  color: string;
}

export interface ChartMarker {
  /** Unix seconds. */
  t: number;
  label: string;
  href?: string;
  tone?: "danger" | "warn" | "info";
}

const AXIS = "#8b929c";
const GRID = "#22262d";

/** A time-series chart: shared time axis, hover readout, optional vertical markers. */
export function TimeChart({
  times,
  series,
  height = 160,
  yMax,
  unit = "",
  markers = [],
  onReady,
  className,
  label,
}: {
  /** Unix seconds, ascending. */
  times: readonly number[];
  series: readonly ChartSeries[];
  height?: number;
  /** Fixed top of the y axis. Omit to fit the data. */
  yMax?: number;
  unit?: string;
  markers?: readonly ChartMarker[];
  /** Called once with the uPlot instance (used by the replay to drive it directly). */
  onReady?: (plot: uPlot) => void;
  className?: string;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const latest = useRef({ times, series });
  latest.current = { times, series };
  const [markerX, setMarkerX] = useState<number[]>([]);
  const markersRef = useRef(markers);
  markersRef.current = markers;
  const seriesKey = series.map((s) => `${s.label}:${s.color}`).join("|");

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let observer: ResizeObserver | undefined;
    let cancelled = false;

    void import("uplot").then(({ default: UPlot }) => {
      if (cancelled) return;
      const place = (plot: uPlot) =>
        setMarkerX(markersRef.current.map((m) => plot.over.offsetLeft + plot.valToPos(m.t, "x", false)));
      const { times: xs, series: ys } = latest.current;
      const plot = new UPlot(
        {
          width: Math.max(node.clientWidth, 80),
          height,
          padding: [8, 8, 0, 0],
          legend: { show: false },
          cursor: { points: { size: 6 }, drag: { x: false, y: false } },
          scales: {
            y: { range: yMax === undefined ? (_u, _min, max) => [0, Math.max(max * 1.1, 1)] : [0, yMax] },
          },
          axes: [
            {
              stroke: AXIS,
              grid: { stroke: GRID, width: 1 },
              ticks: { show: false },
              font: "11px system-ui",
            },
            {
              stroke: AXIS,
              grid: { stroke: GRID, width: 1 },
              ticks: { show: false },
              size: 44,
              font: "11px system-ui",
              values: (_u, vals) => vals.map((v) => `${Math.round(v)}${unit}`),
            },
          ],
          series: [
            {},
            ...ys.map((s) => ({
              label: s.label,
              stroke: s.color,
              width: 1.5,
              fill: ys.length === 1 ? `${s.color}1f` : undefined,
              points: { show: false },
              spanGaps: false,
            })),
          ],
          hooks: {
            draw: [place],
            setSize: [place],
            setCursor: [
              (u) => {
                const el = tip.current;
                if (!el) return;
                const idx = u.cursor.idx;
                if (idx == null || u.cursor.left == null || u.cursor.left < 0) {
                  el.style.opacity = "0";
                  return;
                }
                const time = new Date(u.data[0][idx]! * 1000).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  hour12: false,
                });
                el.textContent = `${time}  ${ys
                  .map((s, i) => {
                    const v = u.data[i + 1]?.[idx];
                    return v == null ? "" : `${s.label} ${Number(v).toFixed(1)}${unit}`;
                  })
                  .filter(Boolean)
                  .join("  ")}`;
                el.style.opacity = "1";
              },
            ],
          },
        },
        [[...xs], ...ys.map((s) => [...s.values])] as uPlot.AlignedData,
        node,
      );
      plotRef.current = plot;
      onReady?.(plot);
      observer = new ResizeObserver(() => plot.setSize({ width: Math.max(node.clientWidth, 80), height }));
      observer.observe(node);
    });

    return () => {
      cancelled = true;
      observer?.disconnect();
      plotRef.current?.destroy();
      plotRef.current = null;
    };
    // The plot is rebuilt only when its shape changes; new data goes through setData below.
  }, [height, yMax, unit, seriesKey, onReady]);

  useEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    plot.setData([[...times], ...series.map((s) => [...s.values])] as uPlot.AlignedData);
  }, [times, series]);

  return (
    <div className={cn("relative", className)}>
      <div ref={host} role="img" aria-label={label} style={{ minHeight: height }} />
      <div
        ref={tip}
        aria-hidden
        className="pointer-events-none absolute left-12 top-1 rounded bg-surface-2 px-2 py-0.5 font-mono text-xs text-text opacity-0"
      />
      {markers.map((m, i) => {
        const x = markerX[i];
        if (x === undefined || !Number.isFinite(x) || x < 0) return null;
        const colour = m.tone === "warn" ? "bg-warn" : m.tone === "info" ? "bg-info" : "bg-danger";
        const common = {
          style: { left: x },
          className: cn("absolute top-0 w-px", colour),
        };
        return (
          <span key={`${m.t}-${i}`} {...common} style={{ ...common.style, height: height - 24 }}>
            {m.href ? (
              <a
                href={m.href}
                aria-label={m.label}
                title={m.label}
                className={cn("absolute -left-1.5 -top-0.5 size-3 rounded-full", colour)}
              />
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
