import { Server } from "lucide-react";
import type { v1 } from "@blackbox/shared";
import { Badge, Card, EmptyState } from "@/components/ui";
import { formatDateTime } from "@/lib/format";

const GOOD = new Set(["running", "active", "up"]);

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <h3 className="mb-3 font-semibold">{title}</h3>
      <ul className="space-y-1.5 text-sm">{children}</ul>
    </Card>
  );
}

/** What the agent found on the server when it first connected. */
export function ServicesPanel({ detail }: { detail: v1.ServerDetail }) {
  const d = detail.discovered;
  if (!d) {
    return (
      <EmptyState
        icon={<Server size={28} aria-hidden />}
        title="Nothing discovered yet"
        description="Once the agent connects, the services, containers and ports it finds on the server show up here."
      />
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-text-muted">Found {formatDateTime(d.at)}</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Group title={`Services (${d.services.length})`}>
          {d.services.map((s) => (
            <li key={s.unit} className="flex items-center justify-between gap-2">
              <span className="truncate font-mono">{s.name}</span>
              <Badge tone={GOOD.has(s.state) ? "ok" : "warn"}>{s.state}</Badge>
            </li>
          ))}
        </Group>
        <Group title={`Open ports (${d.ports.length})`}>
          {d.ports.map((p) => (
            <li key={`${p.port}/${p.protocol}`} className="flex justify-between gap-2">
              <span className="font-mono">
                {p.port}/{p.protocol}
              </span>
              <span className="truncate text-text-muted">{p.process}</span>
            </li>
          ))}
        </Group>
        <Group title={`Containers (${d.containers.length})`}>
          {d.containers.map((c) => (
            <li key={c.name} className="flex items-center justify-between gap-2">
              <span className="truncate font-mono">{c.name}</span>
              <Badge tone={GOOD.has(c.state) ? "ok" : "warn"}>{c.state}</Badge>
            </li>
          ))}
        </Group>
        <Group title={`Software and logs (${d.software.length})`}>
          {d.software.map((s) => (
            <li key={s.name}>
              {s.name} <span className="text-text-muted">{s.version}</span>
              <div className="truncate font-mono text-xs text-text-muted">{s.logPaths.join(", ")}</div>
            </li>
          ))}
        </Group>
      </div>
    </div>
  );
}
