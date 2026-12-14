import Link from "next/link";
import { Button } from "@/components/ui";
import { OpenIncidentsStrip } from "@/components/app/open-incidents-strip";
import { PageHeader } from "@/components/app/page-header";
import { ServerGrid } from "@/components/app/server-grid";

export const metadata = { title: "Overview" };

export default function Page() {
  return (
    <>
      <PageHeader
        title="Overview"
        description="Every server at a glance."
        action={
          <Button asChild size="sm">
            <Link href="/app/servers/new">Add a server</Link>
          </Button>
        }
      />
      <OpenIncidentsStrip />
      <ServerGrid />
    </>
  );
}
