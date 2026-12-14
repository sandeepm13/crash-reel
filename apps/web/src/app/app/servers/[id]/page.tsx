import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { ServerDetail } from "@/components/app/server-detail";

export const metadata = { title: "Server" };

// Reading `params` is dynamic data, so it sits behind Suspense (Cache Components rule).
async function Content({ params }: PageProps<"/app/servers/[id]">) {
  const { id } = await params;
  return <ServerDetail id={id} />;
}

export default function Page(props: PageProps<"/app/servers/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <Content {...props} />
    </Suspense>
  );
}
