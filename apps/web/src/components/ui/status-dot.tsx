import { cn } from "@/lib/cn";

export type Status = "ok" | "warn" | "danger" | "info" | "idle";

const COLOR: Record<Status, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-danger",
  info: "bg-info",
  idle: "bg-text-muted",
};

/** A status light. `pulse` adds the heartbeat ring (transform and opacity only). */
export function StatusDot({
  status,
  pulse = false,
  label,
  className,
}: {
  status: Status;
  pulse?: boolean;
  /** Accessible name. Colour alone is never the only signal. */
  label: string;
  className?: string;
}) {
  return (
    <span role="img" aria-label={label} className={cn("relative inline-flex size-2.5 shrink-0", className)}>
      {pulse ? (
        <span aria-hidden className={cn("absolute inset-0 rounded-full animate-heartbeat", COLOR[status])} />
      ) : null}
      <span aria-hidden className={cn("relative size-2.5 rounded-full", COLOR[status])} />
    </span>
  );
}
