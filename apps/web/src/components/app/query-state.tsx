"use client";

import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui";
import { ApiError } from "@/lib/api/http";

/** A friendly error with a retry button. Never shows raw errors or stack traces. */
export function ErrorState({
  error,
  retry,
  title = "We couldn't load this",
}: {
  error: unknown;
  retry?: () => void;
  title?: string;
}) {
  const message = error instanceof ApiError ? error.message : "Something went wrong. Try again.";
  return (
    <div
      role="alert"
      className="flex flex-col items-center rounded-card border border-danger/30 bg-danger/5 px-6 py-10 text-center"
    >
      <AlertCircle size={24} className="text-danger" aria-hidden />
      <h2 className="mt-3 font-semibold">{title}</h2>
      <p className="mt-1 max-w-sm text-sm text-text-muted">{message}</p>
      {retry ? (
        <Button className="mt-4" variant="secondary" size="sm" onClick={retry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
