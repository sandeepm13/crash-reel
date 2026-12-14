"use client";

import { motion, useReducedMotion } from "motion/react";
import { duration, ease } from "@/lib/motion";

const NOISE = [
  "Dec 14 03:12:01 web-1 nginx[812]: 10.0.4.7 GET /api/items 200 4ms",
  "Dec 14 03:12:01 web-1 app[2210]: cache refresh ok (1,204 keys)",
  "Dec 14 03:12:02 web-1 app[2210]: GET /api/items 200 11ms",
  "Dec 14 03:12:03 web-1 cron[611]: (root) CMD (run-parts /etc/cron.hourly)",
  "Dec 14 03:12:04 web-1 app[2210]: worker 3 heap 1.41 GB",
  "Dec 14 03:12:05 web-1 nginx[812]: 10.0.4.9 GET /health 200 1ms",
  "Dec 14 03:12:06 web-1 app[2210]: worker 3 heap 1.52 GB",
  "Dec 14 03:12:07 web-1 systemd[1]: Started Session 4412 of user deploy.",
  "Dec 14 03:12:08 web-1 app[2210]: GET /api/items 200 14ms",
  "Dec 14 03:12:09 web-1 app[2210]: worker 3 heap 1.77 GB",
];
const CULPRIT = "Dec 14 03:14:07 web-1 kernel: Out of memory: Killed process 2210 (node) total-vm:3127744kB";

export function Problem() {
  const reduced = useReducedMotion();
  return (
    <section className="mx-auto max-w-6xl px-5 py-20">
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <div>
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            The answer is in the logs. Somewhere.
          </h2>
          <p className="mt-4 max-w-lg text-text-muted">
            When a server dies at 3 a.m., thousands of lines look the same. Finding the one that matters takes
            an expert and an hour. An automatic investigation takes seconds.
          </p>
        </div>
        <div
          role="img"
          aria-label="A terminal full of ordinary log lines, with one red line showing the kernel killed the app for running out of memory"
          className="relative overflow-hidden rounded-card border border-border bg-surface-1 font-mono text-xs leading-6"
        >
          <div className="flex gap-1.5 border-b border-border px-4 py-2.5" aria-hidden>
            <span className="size-2.5 rounded-full bg-border" />
            <span className="size-2.5 rounded-full bg-border" />
            <span className="size-2.5 rounded-full bg-border" />
          </div>
          <div className="px-4 py-3" aria-hidden>
            <div className="relative">
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-surface-1 to-transparent" />
              {NOISE.map((line) => (
                <p key={line} className="overflow-hidden text-ellipsis whitespace-nowrap text-text-muted">
                  {line}
                </p>
              ))}
            </div>
            <div className="relative -mx-4 border-l-2 border-danger px-4">
              <motion.span
                initial={reduced ? false : { opacity: 0 }}
                whileInView={{ opacity: 1 }}
                viewport={{ once: true, amount: 0.8 }}
                transition={{ duration: duration.slow, ease, delay: 0.5 }}
                className="absolute inset-0 bg-danger/10"
              />
              <p className="relative overflow-hidden text-ellipsis whitespace-nowrap text-danger">
                {CULPRIT}
              </p>
            </div>
            <div className="relative">
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-surface-1 to-transparent" />
              {NOISE.slice(0, 3).map((line) => (
                <p
                  key={`after-${line}`}
                  className="overflow-hidden text-ellipsis whitespace-nowrap text-text-muted"
                >
                  {line}
                </p>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
