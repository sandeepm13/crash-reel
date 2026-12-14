"use client";

import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Card } from "@/components/ui";
import { ApiError, v1 } from "@/lib/api/http";
import { useAuth } from "@/lib/api/hooks";

type Fields = { email?: string; password?: string };

/** Only follow `next` to a page inside the app, never to another site. */
export function safeNext(next: string | null): string {
  return next && /^\/app(\/|$|\?)/.test(next) && !next.includes("//") ? next : "/app";
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children}
      <p id={`${id}-error`} role="alert" className="mt-1.5 min-h-5 text-sm text-danger">
        {error}
      </p>
    </div>
  );
}

const inputClass =
  "h-10 w-full rounded-control border border-border bg-surface-1 px-3 text-sm text-text placeholder:text-text-muted aria-[invalid=true]:border-danger";

export function AuthForm({ mode, appName }: { mode: "login" | "signup"; appName: string }) {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const auth = useAuth(mode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<Fields>({});
  const [formError, setFormError] = useState<string>();

  function validate(): Fields {
    const found: Fields = {};
    const emailResult = v1.SignupRequestSchema.shape.email.safeParse(email);
    if (!emailResult.success) found.email = "Enter a valid email address.";
    if (mode === "signup") {
      const pw = v1.PasswordSchema.safeParse(password);
      if (!pw.success) found.password = `Password ${pw.error.issues[0]?.message ?? "is not valid"}.`;
    } else if (!password) {
      found.password = "Enter your password.";
    }
    return found;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(undefined);
    const found = validate();
    setErrors(found);
    if (found.email || found.password) return;
    auth.mutate(
      { email, password },
      {
        onSuccess: () => router.push(next),
        onError: (err) => {
          if (err instanceof ApiError) {
            setErrors({ email: err.fields.email, password: err.fields.password });
            setFormError(Object.keys(err.fields).length ? undefined : err.message);
          } else setFormError("Something went wrong. Try again.");
        },
      },
    );
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <Link href="/" className="mb-6 flex items-center justify-center gap-2 font-semibold">
          <span aria-hidden className="size-3 rounded-[3px] bg-accent" />
          {appName}
        </Link>
        <Card className="p-6">
          <h1 className="text-xl font-semibold">
            {mode === "login" ? "Welcome back" : "Create your account"}
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            {mode === "login" ? "Log in to see your servers." : "Add your first server in about a minute."}
          </p>
          <form onSubmit={submit} noValidate className="mt-6">
            <Field id="email" label="Email" error={errors.email}>
              <input
                id="email"
                type="email"
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={!!errors.email}
                aria-describedby="email-error"
                className={inputClass}
              />
            </Field>
            <Field id="password" label="Password" error={errors.password}>
              <div className="relative">
                <input
                  id="password"
                  type={show ? "text" : "password"}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={!!errors.password}
                  aria-describedby="password-error"
                  className={`${inputClass} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? "Hide password" : "Show password"}
                  className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-md text-text-muted hover:text-text"
                >
                  {show ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                </button>
              </div>
            </Field>
            {mode === "signup" ? (
              <p className="-mt-3 mb-4 text-xs text-text-muted">
                At least 10 characters, with a letter and a digit.
              </p>
            ) : null}
            {formError ? (
              <p role="alert" className="mb-4 rounded-control bg-danger/10 px-3 py-2 text-sm text-danger">
                {formError}
              </p>
            ) : null}
            <Button type="submit" className="w-full" disabled={auth.isPending}>
              {auth.isPending ? "One moment…" : mode === "login" ? "Log in" : "Create account"}
            </Button>
          </form>
        </Card>
        <p className="mt-4 text-center text-sm text-text-muted">
          {mode === "login" ? (
            <>
              New here?{" "}
              <Link href="/signup" className="text-accent underline-offset-2 hover:underline">
                Create an account
              </Link>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <Link href="/login" className="text-accent underline-offset-2 hover:underline">
                Log in
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
