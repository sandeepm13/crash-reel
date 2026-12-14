import Link from "next/link";
import { Button } from "@/components/ui";
import { PageHeader } from "@/components/app/page-header";
import { ServerGrid } from "@/components/app/server-grid";

export const metadata = { title: "Servers" };

export default function Page() {
  return (
    <>
      <PageHeader
        title="Servers"
        action={
          <Button asChild size="sm">
            <Link href="/app/servers/new">Add a server</Link>
          </Button>
        }
      />
      <ServerGrid />
    </>
  );
}
