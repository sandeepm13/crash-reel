"use client";

import { Plus, Server } from "lucide-react";
import Link from "next/link";
import { Button, Card, EmptyState, Skeleton } from "@/components/ui";
import { useServers } from "@/lib/api/hooks";
import { useLiveServers } from "@/lib/live";
import { ErrorState } from "./query-state";
import { ServerCard } from "./server-card";

export function ServerGrid() {
  const servers = useServers();
  useLiveServers(servers.data?.map((s) => s.id) ?? []);

  if (servers.isPending) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading servers">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="space-y-4">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-11 w-full" />
          </Card>
        ))}
      </div>
    );
  }
  if (servers.isError) return <ErrorState error={servers.error} retry={() => void servers.refetch()} />;
  if (servers.data.length === 0) {
    return (
      <EmptyState
        icon={<Server size={28} aria-hidden />}
        title="No servers yet"
        description="Add your first server. You paste one command, and we start recording right away."
        action={
          <Button asChild>
            <Link href="/app/servers/new">Add your first server</Link>
          </Button>
        }
      />
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {servers.data.map((s) => (
        <ServerCard key={s.id} server={s} />
      ))}
      <Link
        href="/app/servers/new"
        className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-card border border-dashed border-border text-sm text-text-muted hover:text-text"
      >
        <Plus size={20} aria-hidden />
        Add a server
      </Link>
    </div>
  );
}
