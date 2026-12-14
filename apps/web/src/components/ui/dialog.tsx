"use client";

import { Dialog as D } from "radix-ui";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-[55] bg-black/70" />
      <D.Content className="fixed left-1/2 top-1/2 z-[56] w-[min(92vw,28rem)] -translate-x-1/2 -translate-y-1/2 rounded-card border border-border bg-surface-1 p-6 shadow-2xl">
        <D.Title className="text-lg font-semibold">{title}</D.Title>
        <D.Description className="mt-1 text-sm text-text-muted">{description}</D.Description>
        <div className="mt-4">{children}</div>
        <D.Close
          aria-label="Close"
          className="absolute right-3 top-3 rounded-md p-1.5 text-text-muted hover:bg-surface-2 hover:text-text"
        >
          <X size={16} aria-hidden />
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}
