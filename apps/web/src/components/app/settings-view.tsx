"use client";

import { Bell, Hash, Mail } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, Card, EmptyState, Skeleton, useToast } from "@/components/ui";
import { ApiError, v1 } from "@/lib/api/http";
import {
  useAddChannel,
  useChangePassword,
  useChannels,
  useDeleteChannel,
  useLogout,
  useMe,
  useTestChannel,
} from "@/lib/api/hooks";
import { ErrorState } from "./query-state";

const input =
  "h-10 w-full rounded-control border border-border bg-surface-1 px-3 text-sm text-text placeholder:text-text-muted aria-[invalid=true]:border-danger";

const TYPE_LABEL: Record<v1.AlertChannelType, string> = {
  discord: "Discord",
  slack: "Slack",
  email: "Email",
};
const TARGET_HELP: Record<v1.AlertChannelType, string> = {
  discord: "Discord webhook URL (Server settings → Integrations → Webhooks)",
  slack: "Slack incoming-webhook URL",
  email: "Email address",
};

function AddChannel() {
  const add = useAddChannel();
  const toast = useToast();
  const [type, setType] = useState<v1.AlertChannelType>("discord");
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string>();

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = v1.CreateAlertChannelRequestSchema.safeParse({ type, name, target });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.path.includes("target")
          ? `Target ${parsed.error.issues[0]?.message}.`
          : "Give the channel a name.",
      );
      return;
    }
    setError(undefined);
    add.mutate(parsed.data, {
      onSuccess: () => {
        setName("");
        setTarget("");
        toast("Channel added. Send a test to check it works.", "ok");
      },
      onError: (err) => setError(err instanceof ApiError ? err.message : "Could not add the channel."),
    });
  }

  return (
    <form onSubmit={submit} noValidate className="mt-4 grid gap-3 sm:grid-cols-[8rem_1fr]">
      <div>
        <label htmlFor="ch-type" className="sr-only">
          Channel type
        </label>
        <select
          id="ch-type"
          className={input}
          value={type}
          onChange={(e) => setType(e.target.value as v1.AlertChannelType)}
        >
          {v1.AlertChannelTypeSchema.options.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="ch-name" className="sr-only">
          Channel name
        </label>
        <input
          id="ch-name"
          className={input}
          placeholder="Name, e.g. On-call"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="ch-target" className="sr-only">
          {TARGET_HELP[type]}
        </label>
        <input
          id="ch-target"
          className={input}
          placeholder={TARGET_HELP[type]}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          autoComplete="off"
        />
      </div>
      <p role="alert" className="min-h-5 text-sm text-danger sm:col-span-2">
        {error}
      </p>
      <div className="sm:col-span-2">
        <Button type="submit" size="sm" disabled={add.isPending}>
          {add.isPending ? "Adding…" : "Add channel"}
        </Button>
      </div>
    </form>
  );
}

function Channels() {
  const channels = useChannels();
  const test = useTestChannel();
  const remove = useDeleteChannel();
  const toast = useToast();

  if (channels.isPending) return <Skeleton className="mt-4 h-20 w-full" />;
  if (channels.isError) return <ErrorState error={channels.error} retry={() => void channels.refetch()} />;
  if (!channels.data.length) {
    return (
      <div className="mt-4">
        <EmptyState
          icon={<Bell size={28} aria-hidden />}
          title="No alert channels yet"
          description="Add one below and we'll message you the moment something breaks."
        />
      </div>
    );
  }
  return (
    <ul className="mt-4 divide-y divide-border rounded-card border border-border">
      {channels.data.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          {c.type === "email" ? <Mail size={16} aria-hidden /> : <Hash size={16} aria-hidden />}
          <span className="font-medium">{c.name}</span>
          <span className="text-sm text-text-muted">
            {TYPE_LABEL[c.type]} · …{c.targetHint}
          </span>
          <span className="flex-1" />
          <Button
            size="sm"
            variant="secondary"
            disabled={test.isPending}
            onClick={() =>
              test.mutate(c.id, {
                onSuccess: () => toast(`Test sent to ${c.name}.`, "ok"),
                onError: () => toast("The test could not be sent.", "danger"),
              })
            }
          >
            Send test
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Delete ${c.name}`}
            onClick={() => remove.mutate(c.id, { onSuccess: () => toast("Channel removed.", "ok") })}
          >
            Delete
          </Button>
        </li>
      ))}
    </ul>
  );
}

function PasswordForm() {
  const change = useChangePassword();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState<string>();

  function submit(e: FormEvent) {
    e.preventDefault();
    const pw = v1.PasswordSchema.safeParse(next);
    if (!current) return setError("Enter your current password.");
    if (!pw.success) return setError(`New password ${pw.error.issues[0]?.message ?? "is not valid"}.`);
    setError(undefined);
    change.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          setCurrent("");
          setNext("");
          toast("Password changed.", "ok");
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : "Could not change the password."),
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="mt-4 max-w-sm space-y-3">
      <div>
        <label htmlFor="pw-current" className="mb-1 block text-sm font-medium">
          Current password
        </label>
        <input
          id="pw-current"
          type="password"
          autoComplete="current-password"
          className={input}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </div>
      <div>
        <label htmlFor="pw-new" className="mb-1 block text-sm font-medium">
          New password
        </label>
        <input
          id="pw-new"
          type="password"
          autoComplete="new-password"
          className={input}
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </div>
      <p role="alert" className="min-h-5 text-sm text-danger">
        {error}
      </p>
      <Button type="submit" size="sm" variant="secondary" disabled={change.isPending}>
        {change.isPending ? "Saving…" : "Change password"}
      </Button>
    </form>
  );
}

export function SettingsView() {
  const me = useMe();
  const logout = useLogout();
  return (
    <div className="max-w-3xl space-y-4">
      <Card>
        <h2 className="font-semibold">Alert channels</h2>
        <p className="mt-1 text-sm text-text-muted">Where we send a message when a server has a problem.</p>
        <Channels />
        <AddChannel />
      </Card>
      <Card>
        <h2 className="font-semibold">Account</h2>
        <p className="mt-1 text-sm text-text-muted">Signed in as {me.data?.email ?? "…"}</p>
        <PasswordForm />
        <Button className="mt-4" variant="ghost" size="sm" onClick={() => logout.mutate()}>
          Sign out
        </Button>
      </Card>
    </div>
  );
}
