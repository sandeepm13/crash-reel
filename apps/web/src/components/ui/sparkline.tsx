"use client";

import { useEffect, useRef } from "react";
import type uPlot from "uplot";

/**
 * A tiny canvas line chart (uPlot). `values` are y values; x is the index.
 * New values update the same plot (setData) instead of rebuilding it, so live data slides smoothly.
 */
export function Sparkline({
  values,
  color = "#ff6a1a",
  height = 40,
  max,
  label,
  className,
}: {
  values: readonly number[];
  color?: string;
  height?: number;
  /** Fixed top of the y axis (for percentages: 100). Omit to fit the data. */
  max?: number;
  /** Accessible summary of what the chart shows. */
  label: string;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const latest = useRef(values);
  latest.current = values;

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let observer: ResizeObserver | undefined;
    let cancelled = false;

    void import("uplot").then(({ default: UPlot }) => {
      if (cancelled) return;
      const data = (): uPlot.AlignedData => [latest.current.map((_, i) => i), [...latest.current]];
      const plot = new UPlot(
        {
          width: Math.max(node.clientWidth, 40),
          height,
          padding: [2, 0, 2, 0],
          cursor: { show: false },
          legend: { show: false },
          select: { show: false, left: 0, top: 0, width: 0, height: 0 },
          axes: [{ show: false }, { show: false }],
          scales: {
            x: { time: false },
            y: max === undefined ? {} : { range: [0, max] },
          },
          series: [{}, { stroke: color, width: 1.5, fill: `${color}22`, points: { show: false } }],
        },
        data(),
        node,
      );
      plotRef.current = plot;
      observer = new ResizeObserver(() => plot.setSize({ width: Math.max(node.clientWidth, 40), height }));
      observer.observe(node);
    });

    return () => {
      cancelled = true;
      observer?.disconnect();
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [color, height, max]);

  useEffect(() => {
    plotRef.current?.setData([values.map((_, i) => i), [...values]]);
  }, [values]);

  return (
    <div ref={host} role="img" aria-label={label} className={className} style={{ height, minWidth: 40 }} />
  );
}
