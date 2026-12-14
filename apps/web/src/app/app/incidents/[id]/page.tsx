import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { IncidentView } from "@/components/report/incident-view";

export const metadata = { title: "Incident" };

// Reading `params` is dynamic data, so it sits behind Suspense (Cache Components rule).
async function Content({ params }: PageProps<"/app/incidents/[id]">) {
  const { id } = await params;
  return <IncidentView id={id} />;
}

export default function Page(props: PageProps<"/app/incidents/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <Content {...props} />
    </Suspense>
  );
}
