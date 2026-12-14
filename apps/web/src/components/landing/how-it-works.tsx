"use client";

import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { Cpu, Terminal, FileText } from "lucide-react";
import { useRef } from "react";

const STEPS = [
  {
    icon: Terminal,
    title: "Paste one command",
    text: "It finds your services and their logs by itself. No config files, no DevOps knowledge.",
  },
  {
    icon: Cpu,
    title: "It records, quietly",
    text: "CPU, memory, disk, network, top processes and logs every 5 seconds. It only reads. It never changes anything.",
  },
  {
    icon: FileText,
    title: "When it breaks, it explains",
    text: "It investigates like an experienced engineer and writes what happened, why, and the exact commands to fix it.",
  },
];

export function HowItWorks() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 75%", "end 60%"] });
  const scaleY = useTransform(scrollYProgress, [0, 1], [0, 1]);

  return (
    <section id="how" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-20">
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">How it works</h2>
      <div ref={ref} className="relative mt-12 max-w-2xl">
        <div aria-hidden className="absolute bottom-4 left-5 top-4 w-px bg-border" />
        <motion.div
          aria-hidden
          style={{ scaleY: reduced ? 1 : scaleY, transformOrigin: "top" }}
          className="absolute bottom-4 left-5 top-4 w-px bg-accent"
        />
        <ol className="space-y-12">
          {STEPS.map(({ icon: Icon, title, text }, i) => (
            <li key={title} className="relative flex gap-5">
              <span className="relative z-10 flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-surface-1 text-accent">
                <Icon size={18} aria-hidden />
              </span>
              <div>
                <p className="text-xs font-medium text-text-muted">Step {i + 1}</p>
                <h3 className="text-xl font-semibold">{title}</h3>
                <p className="mt-1 text-text-muted">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
