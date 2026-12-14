import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

/** A loading placeholder. The shimmer is a moving overlay: transform only. */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden
      className={cn("relative overflow-hidden rounded-control bg-surface-2", className)}
      {...props}
    >
      <div className="absolute inset-0 animate-shimmer bg-gradient-to-r from-transparent via-white/5 to-transparent" />
    </div>
  );
}
