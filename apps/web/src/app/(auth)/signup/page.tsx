import { Suspense } from "react";
import { AuthForm } from "@/components/app/auth-form";
import { appName } from "@/lib/app-name";

export const metadata = { title: "Sign up" };

export default function Page() {
  return (
    <Suspense>
      <AuthForm mode="signup" appName={appName()} />
    </Suspense>
  );
}
