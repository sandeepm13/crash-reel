"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { useAllIncidents } from "@/lib/api/hooks";
import { timeAgo } from "@/lib/format";

/** Shows only when something is open: a calm page stays calm. */
export function OpenIncidentsStrip() {
  const open = useAllIncidents("open");
  if (!open.data?.length) return null;
  return (
    <section
      aria-label="Open incidents"
      className="mb-6 rounded-card border border-danger/40 bg-danger/5 p-4"
    >
      <h2 className="flex items-center gap-2 text-sm font-semibold text-danger">
        <AlertTriangle size={16} aria-hidden />
        {open.data.length} open {open.data.length === 1 ? "incident" : "incidents"}
      </h2>
      <ul className="mt-2 space-y-1">
        {open.data.slice(0, 4).map((i) => (
          <li key={i.id}>
            <Link
              href={`/app/incidents/${i.id}`}
              className="flex flex-wrap items-baseline gap-x-3 rounded-md py-1 text-sm hover:underline"
            >
              <span className="font-medium">{i.title}</span>
              <span className="text-text-muted">
                {i.serverName} · {timeAgo(i.startedAt)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
