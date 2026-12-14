"use client";

import { useEffect, useRef } from "react";
import type uPlot from "uplot";

/** A tiny canvas line chart (uPlot). `y` values only; x is the index. */
export function Sparkline({
  values,
  color = "#ff6a1a",
  height = 40,
  label,
  className,
}: {
  values: readonly number[];
  color?: string;
  height?: number;
  /** Accessible summary of what the chart shows. */
  label: string;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = host.current;
    if (!node || values.length < 2) return;
    let plot: uPlot | undefined;
    let observer: ResizeObserver | undefined;
    let cancelled = false;

    void import("uplot").then(({ default: UPlot }) => {
      if (cancelled) return;
      const xs = values.map((_, i) => i);
      plot = new UPlot(
        {
          width: Math.max(node.clientWidth, 40),
          height,
          padding: [2, 0, 2, 0],
          cursor: { show: false },
          legend: { show: false },
          select: { show: false, left: 0, top: 0, width: 0, height: 0 },
          axes: [{ show: false }, { show: false }],
          scales: { x: { time: false } },
          series: [
            {},
            {
              stroke: color,
              width: 1.5,
              fill: `${color}22`,
              points: { show: false },
            },
          ],
        },
        [xs, [...values]],
        node,
      );
      observer = new ResizeObserver(() => {
        plot?.setSize({ width: Math.max(node.clientWidth, 40), height });
      });
      observer.observe(node);
    });

    return () => {
      cancelled = true;
      observer?.disconnect();
      plot?.destroy();
    };
  }, [values, color, height]);

  return (
    <div ref={host} role="img" aria-label={label} className={className} style={{ height, minWidth: 40 }} />
  );
}
