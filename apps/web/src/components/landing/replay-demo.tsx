"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { memorySeries } from "@/lib/sample-data";
import { useInView } from "./use-in-view";

const SERIES = memorySeries(120);
const CRASH_INDEX = Math.floor(SERIES.length * 0.88);

const REPORT_LINES = [
  "What happened",
  "The kernel killed your app (node, pid 2210) at 03:14:07 because the server ran out of memory.",
  "",
  "Why",
  "Memory climbed from 38% to 96% in 10 minutes. The app's heap grew on every request and never came back down, which points to a leak.",
  "",
  "Fix it now",
  "$ sudo systemctl restart app",
  "",
  "Stop it happening again",
  "Cap the service at 1.5 GB so one leak cannot take the whole server down.",
];
const REPORT = REPORT_LINES.join("\n");

// Timeline in seconds: memory climbs, crash flash, report types out, hold, loop.
const CLIMB = 7;
const FLASH = 0.6;
const TYPE = 5;
const HOLD = 2.5;
const LOOP = CLIMB + FLASH + TYPE + HOLD;

function draw(canvas: HTMLCanvasElement, t: number) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = "#22262d";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const y = Math.round((h * i) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const progress = Math.min(1, t / CLIMB);
  const last = Math.min(SERIES.length - 1, Math.floor(progress * CRASH_INDEX));
  const x = (i: number) => (i / (SERIES.length - 1)) * w;
  const y = (v: number) => h - 8 - (v / 100) * (h - 16);

  const crashed = t >= CLIMB;
  const end = crashed ? SERIES.length - 1 : last;
  const stroke = crashed ? "#ff4d4f" : "#ff6a1a";

  ctx.beginPath();
  for (let i = 0; i <= end; i++) {
    if (i === 0) ctx.moveTo(x(i), y(SERIES[i] ?? 0));
    else ctx.lineTo(x(i), y(SERIES[i] ?? 0));
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.stroke();

  if (crashed) {
    ctx.strokeStyle = "#ff4d4f";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x(CRASH_INDEX), 0);
    ctx.lineTo(x(CRASH_INDEX), h);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

export function ReplayDemo() {
  const reduced = useReducedMotion();
  const [wrapRef, inView] = useInView<HTMLDivElement>(0.3);
  const canvas = useRef<HTMLCanvasElement>(null);
  const flash = useRef<HTMLDivElement>(null);
  const reportEl = useRef<HTMLPreElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const memoryEl = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const node = canvas.current;
    if (!node) return;

    const render = (t: number) => {
      draw(node, t);
      const idx = t >= CLIMB ? CRASH_INDEX : Math.floor(Math.min(1, t / CLIMB) * CRASH_INDEX);
      const mem = t >= CLIMB ? 96 : (SERIES[idx] ?? 0);
      if (memoryEl.current) memoryEl.current.textContent = `${Math.round(mem)}%`;
      if (clock.current)
        clock.current.textContent =
          t >= CLIMB ? "03:14:07" : `03:${String(4 + Math.floor((t / CLIMB) * 10)).padStart(2, "0")}`;
      if (flash.current) {
        const f = t >= CLIMB && t < CLIMB + FLASH ? 1 - (t - CLIMB) / FLASH : 0;
        flash.current.style.opacity = String(f * 0.55);
      }
      if (reportEl.current) {
        const typed = Math.max(0, (t - CLIMB - FLASH) / TYPE);
        reportEl.current.textContent = REPORT.slice(0, Math.floor(Math.min(1, typed) * REPORT.length));
      }
    };

    if (reduced) {
      render(CLIMB + FLASH + TYPE);
      return;
    }
    if (!inView) return;

    let raf = 0;
    const start = performance.now();
    const loop = (now: number) => {
      render(((now - start) / 1000) % LOOP);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const onResize = () => render(((performance.now() - start) / 1000) % LOOP);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [reduced, inView]);

  return (
    <section id="replay" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-20">
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Watch a crash, then read why</h2>
      <p className="mt-3 max-w-2xl text-text-muted">
        Every crash comes with a replay of the last 10 minutes and a report written for humans. This one plays
        by itself, from sample data.
      </p>
      <div
        ref={wrapRef}
        className="mt-10 grid overflow-hidden rounded-card border border-border bg-surface-1 lg:grid-cols-2"
      >
        <div className="relative border-b border-border p-5 lg:border-b-0 lg:border-r">
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-text-muted">Memory, web-1</span>
            <span className="font-mono text-text-muted">
              <span ref={clock}>03:14:07</span>
            </span>
          </div>
          <p className="mt-1 text-3xl font-semibold">
            <span ref={memoryEl}>96%</span>
          </p>
          <div className="relative mt-4 h-44">
            <canvas
              ref={canvas}
              className="size-full"
              role="img"
              aria-label="Memory usage rising from 38 percent to 96 percent, then the app is killed"
            />
            <div
              ref={flash}
              aria-hidden
              className="pointer-events-none absolute inset-0 bg-danger opacity-0"
            />
          </div>
        </div>
        <div className="p-5">
          <p className="text-sm text-text-muted">Report</p>
          <pre
            ref={reportEl}
            aria-hidden
            className="mt-2 min-h-[16rem] whitespace-pre-wrap font-sans text-sm leading-6 text-text"
          />
          <div className="sr-only">
            {REPORT_LINES.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
