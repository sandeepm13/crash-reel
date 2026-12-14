"use client";

import { motion, useReducedMotion } from "motion/react";
import {
  Clock,
  Cpu,
  FileCog,
  FileText,
  Globe,
  GitCommitHorizontal,
  HardDrive,
  KeyRound,
  MemoryStick,
  Network,
  ScrollText,
  Skull,
  Files,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { duration, ease } from "@/lib/motion";

const CHECKS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Skull, title: "What died", text: "Which service or container stopped, and how." },
  { icon: ScrollText, title: "Kernel log", text: "Out-of-memory kills and hardware errors." },
  { icon: MemoryStick, title: "Memory", text: "Who was using it, and was it climbing." },
  { icon: HardDrive, title: "Disk", text: "Full disks stop databases and logs cold." },
  { icon: Files, title: "Inodes", text: "Out of file slots even with space free." },
  { icon: Cpu, title: "CPU load", text: "Runaway processes and saturation." },
  { icon: FileText, title: "Service logs", text: "The last words of the app itself." },
  { icon: GitCommitHorizontal, title: "Recent changes", text: "Deploys and edits just before." },
  { icon: FileCog, title: "Config check", text: "Mistakes in the service's own config." },
  { icon: Network, title: "Ports", text: "Something else already holding the port." },
  { icon: Globe, title: "Network", text: "DNS, connectivity and dependencies." },
  { icon: ShieldCheck, title: "Certificates", text: "Expired or soon-to-expire TLS certs." },
  { icon: KeyRound, title: "Auth log", text: "Unusual logins and brute-force noise." },
  { icon: Clock, title: "Clock", text: "Time drift that breaks tokens and TLS." },
];

export function Checks() {
  const reduced = useReducedMotion();
  return (
    <section id="checks" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-20">
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">14 checks, run for you</h2>
      <p className="mt-3 max-w-2xl text-text-muted">
        The same checklist an experienced engineer walks through, started the moment something crashes.
        Read-only, always.
      </p>
      <ul className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {CHECKS.map(({ icon: Icon, title, text }, i) => (
          <motion.li
            key={title}
            initial={reduced ? false : { opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: duration.base, ease, delay: (i % 4) * 0.05 }}
            className="rounded-card border border-border bg-surface-1 p-4"
          >
            <Icon size={18} className="text-accent" aria-hidden />
            <h3 className="mt-3 text-sm font-semibold">{title}</h3>
            <p className="mt-1 text-sm leading-5 text-text-muted">{text}</p>
          </motion.li>
        ))}
      </ul>
    </section>
  );
}
