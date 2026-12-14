"use client";

import { motion, useReducedMotion } from "motion/react";
import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button, Card, CommandChip } from "@/components/ui";
import { ApiError, v1 } from "@/lib/api/http";
import { useCreateServer, useServer } from "@/lib/api/hooks";
import { useLiveServer } from "@/lib/live";
import { duration, ease } from "@/lib/motion";

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Card>
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <span className="flex size-6 items-center justify-center rounded-full bg-accent/15 text-xs text-accent">
          {n}
        </span>
        {title}
      </h2>
      {children}
    </Card>
  );
}

function NameStep({ onCreated }: { onCreated: (r: v1.CreateServerResponse) => void }) {
  const create = useCreateServer();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = v1.CreateServerRequestSchema.safeParse({ name });
    if (!parsed.success) {
      setError("Give it a short name using letters, digits, spaces, dots or dashes.");
      return;
    }
    setError(undefined);
    create.mutate(parsed.data, {
      onSuccess: onCreated,
      onError: (err) =>
        setError(err instanceof ApiError ? err.message : "Could not create the server. Try again."),
    });
  }

  return (
    <Step n={1} title="Name your server">
      <form onSubmit={submit} noValidate className="flex flex-wrap items-start gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor="server-name" className="sr-only">
            Server name
          </label>
          <input
            id="server-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. web-1 or production"
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            aria-describedby="server-name-error"
            className="h-10 w-full rounded-control border border-border bg-surface-1 px-3 text-sm text-text placeholder:text-text-muted aria-[invalid=true]:border-danger"
          />
          <p id="server-name-error" role="alert" className="mt-1.5 min-h-5 text-sm text-danger">
            {error}
          </p>
        </div>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Creating…" : "Continue"}
        </Button>
      </form>
    </Step>
  );
}

function Radar({ reduced }: { reduced: boolean | null }) {
  return (
    <div className="relative mx-auto my-4 flex size-24 items-center justify-center" aria-hidden>
      <span className="size-3 rounded-full bg-accent" />
      {reduced
        ? null
        : [0, 1].map((i) => (
            <motion.span
              key={i}
              className="absolute inset-0 rounded-full border border-accent"
              initial={{ scale: 0.2, opacity: 0.8 }}
              animate={{ scale: 1, opacity: 0 }}
              transition={{ duration: 2.4, ease: "easeOut", repeat: Infinity, delay: i * 1.2 }}
            />
          ))}
    </div>
  );
}

function Discovered({ detail }: { detail: v1.ServerDetail }) {
  const reduced = useReducedMotion();
  const d = detail.discovered;
  const rows = [
    { label: "Services", items: (d?.services ?? []).map((s) => s.name) },
    { label: "Containers", items: (d?.containers ?? []).map((c) => c.name) },
    { label: "Open ports", items: (d?.ports ?? []).map((p) => `${p.port}/${p.protocol}`) },
    { label: "Log files", items: (d?.software ?? []).flatMap((s) => s.logPaths) },
  ].filter((r) => r.items.length > 0);

  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      {rows.map((row, i) => (
        <motion.div
          key={row.label}
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: duration.base, ease, delay: reduced ? 0 : i * 0.12 }}
        >
          <h3 className="text-sm font-medium">
            {row.label} <span className="text-text-muted">({row.items.length})</span>
          </h3>
          <ul className="mt-1 space-y-0.5 font-mono text-xs text-text-muted">
            {row.items.slice(0, 6).map((item) => (
              <li key={item} className="truncate">
                {item}
              </li>
            ))}
            {row.items.length > 6 ? <li>and {row.items.length - 6} more</li> : null}
          </ul>
        </motion.div>
      ))}
    </div>
  );
}

function WaitStep({ serverId }: { serverId: string }) {
  const reduced = useReducedMotion();
  const server = useServer(serverId, { poll: true });
  useLiveServer(serverId);
  const connected = server.data && server.data.status !== "pending";

  return (
    <Step n={3} title={connected ? "Connected" : "Waiting for your server"}>
      <div role="status" aria-live="polite">
        {connected && server.data ? (
          <motion.div
            initial={reduced ? false : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: duration.base, ease }}
          >
            <p className="flex items-center gap-2 text-ok">
              <CheckCircle2 size={20} aria-hidden /> {server.data.name} is connected.
            </p>
            <Discovered detail={server.data} />
            <p className="mt-6 font-medium">
              You&apos;re all set. We&apos;ll tell you when something breaks.
            </p>
            <Button asChild className="mt-3">
              <Link href={`/app/servers/${serverId}`}>Open the server</Link>
            </Button>
          </motion.div>
        ) : (
          <>
            <Radar reduced={reduced} />
            <p className="text-center text-sm text-text-muted">
              Listening for the agent. This page updates by itself, no need to refresh.
            </p>
          </>
        )}
      </div>
    </Step>
  );
}

export function Onboarding() {
  const [created, setCreated] = useState<v1.CreateServerResponse>();

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {created ? (
        <Step n={1} title={`Named “${created.server.name}”`}>
          <p className="text-sm text-text-muted">Created. Now connect it.</p>
        </Step>
      ) : (
        <NameStep onCreated={setCreated} />
      )}
      {created ? (
        <>
          <Step n={2} title="Run this on the server">
            <CommandChip command={created.enrollment.installCommand} />
            <p className="mt-2 text-xs text-text-muted">
              Run it as root on any Linux server. The agent only reads: it never changes anything. The command
              works once and expires {new Date(created.enrollment.expiresAt).toLocaleString()}.
            </p>
          </Step>
          <WaitStep serverId={created.server.id} />
        </>
      ) : null}
    </div>
  );
}
