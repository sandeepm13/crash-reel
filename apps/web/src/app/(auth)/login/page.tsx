import { Suspense } from "react";
import { AuthForm } from "@/components/app/auth-form";
import { appName } from "@/lib/app-name";

export const metadata = { title: "Log in" };

export default function Page() {
  return (
    <Suspense>
      <AuthForm mode="login" appName={appName()} />
    </Suspense>
  );
}
