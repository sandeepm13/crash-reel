"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { v1 } from "@blackbox/shared";
import {
  Button,
  Card,
  CommandChip,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  useToast,
} from "@/components/ui";
import { useDeleteServer, useRotateKey } from "@/lib/api/hooks";
import { ApiError } from "@/lib/api/http";

export function ServerSettings({ server }: { server: v1.ServerDetail }) {
  const router = useRouter();
  const toast = useToast();
  const rotate = useRotateKey();
  const remove = useDeleteServer();
  const [enrollment, setEnrollment] = useState<v1.Enrollment>();

  function onRotate() {
    rotate.mutate(server.id, {
      onSuccess: setEnrollment,
      onError: (e) => toast(e instanceof ApiError ? e.message : "Could not create a new command.", "danger"),
    });
  }

  function onDelete() {
    remove.mutate(server.id, {
      onSuccess: () => {
        toast(`${server.name} was deleted.`, "ok");
        router.push("/app/servers");
      },
      onError: (e) => toast(e instanceof ApiError ? e.message : "Could not delete the server.", "danger"),
    });
  }

  return (
    <div className="max-w-2xl space-y-4">
      <Card>
        <h3 className="font-semibold">Connect again</h3>
        <p className="mt-1 text-sm text-text-muted">
          Reinstalling or moving the agent? Make a fresh install command. The old agent key stops working.
        </p>
        <Dialog>
          <DialogTrigger asChild>
            <Button className="mt-3" variant="secondary" size="sm" disabled={rotate.isPending}>
              Make a new install command
            </Button>
          </DialogTrigger>
          <DialogContent
            title="Make a new install command?"
            description="The agent already running on this server will stop being accepted until you run the new command there."
          >
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost" size="sm">
                  Cancel
                </Button>
              </DialogClose>
              <DialogClose asChild>
                <Button size="sm" onClick={onRotate}>
                  Make it
                </Button>
              </DialogClose>
            </div>
          </DialogContent>
        </Dialog>
        {enrollment ? <CommandChip className="mt-3" command={enrollment.installCommand} /> : null}
      </Card>
      <Card className="border-danger/30">
        <h3 className="font-semibold">Delete this server</h3>
        <p className="mt-1 text-sm text-text-muted">
          Removes its metrics, logs and incidents for good. The agent on the machine keeps running until you
          uninstall it there.
        </p>
        <Dialog>
          <DialogTrigger asChild>
            <Button className="mt-3" variant="danger" size="sm">
              Delete server
            </Button>
          </DialogTrigger>
          <DialogContent title={`Delete ${server.name}?`} description="This cannot be undone.">
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost" size="sm">
                  Keep it
                </Button>
              </DialogClose>
              <Button variant="danger" size="sm" onClick={onDelete} disabled={remove.isPending}>
                {remove.isPending ? "Deleting…" : "Delete forever"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </Card>
    </div>
  );
}
