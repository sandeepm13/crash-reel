import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/app/shell";
import { appName } from "@/lib/app-name";

export const metadata: Metadata = { title: { template: `%s · ${appName()}`, default: appName() } };

export default function Layout({ children }: LayoutProps<"/app">) {
  return (
    <Suspense>
      <AppShell name={appName()}>
        <Suspense>{children}</Suspense>
      </AppShell>
    </Suspense>
  );
}
