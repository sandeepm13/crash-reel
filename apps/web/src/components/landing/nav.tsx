import Link from "next/link";
import { Button } from "@/components/ui";
import { appName } from "@/lib/app-name";

export function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/95">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <span aria-hidden className="size-3 rounded-[3px] bg-accent" />
          {appName()}
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          <a
            href="#how"
            className="hidden rounded-control px-3 py-2 text-sm text-text-muted hover:text-text sm:block"
          >
            How it works
          </a>
          <a
            href="#checks"
            className="hidden rounded-control px-3 py-2 text-sm text-text-muted hover:text-text sm:block"
          >
            What it checks
          </a>
          <Button asChild variant="ghost" size="sm">
            <Link href="/login">Log in</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/signup">Get started</Link>
          </Button>
        </nav>
      </div>
    </header>
  );
}
