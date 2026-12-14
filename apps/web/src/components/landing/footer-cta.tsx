import { Code2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui";

export function OpenSource({ githubUrl }: { githubUrl?: string }) {
  return (
    <section className="mx-auto max-w-6xl px-5 py-20">
      <div className="rounded-card border border-border bg-surface-1 p-8 sm:p-12">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Open source. Run it yourself.</h2>
        <p className="mt-3 max-w-2xl text-text-muted">
          Your metrics and logs live in your own database, on your own infrastructure. When an incident
          matches none of the built-in rules, a redacted summary is sent to an AI to explain it, and you can
          turn that off.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/signup">Add your first server</Link>
          </Button>
          {githubUrl ? (
            <Button asChild size="lg" variant="secondary">
              <a href={githubUrl} rel="noreferrer">
                <Code2 size={18} aria-hidden /> View the source
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export function Footer({ name }: { name: string }) {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-8 text-sm text-text-muted">
        <span>{name}. A flight recorder for Linux servers.</span>
        <span>It only reads. It never changes your server.</span>
      </div>
    </footer>
  );
}
