"use client";

import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, LayoutDashboard, LogOut, Server, Settings, type LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { StatusDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useLogout, useMe } from "@/lib/api/hooks";
import { useLiveConnected } from "@/lib/live";
import { duration, ease } from "@/lib/motion";

const NAV: { href: string; label: string; icon: LucideIcon; shortcut: string }[] = [
  { href: "/app", label: "Overview", icon: LayoutDashboard, shortcut: "o" },
  { href: "/app/servers", label: "Servers", icon: Server, shortcut: "s" },
  { href: "/app/incidents", label: "Incidents", icon: AlertTriangle, shortcut: "i" },
  { href: "/app/settings", label: "Settings", icon: Settings, shortcut: "," },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/app" ? pathname === "/app" : pathname === href || pathname.startsWith(`${href}/`);
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)
  );
}

/** "g" then a letter jumps between sections; "/" focuses the search box on the page, if any. */
function useShortcuts() {
  const router = useRouter();
  const armed = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (armed.current) {
        armed.current = false;
        const target = NAV.find((n) => n.shortcut === e.key);
        if (target) {
          e.preventDefault();
          router.push(target.href);
        }
        return;
      }
      if (e.key === "g") {
        armed.current = true;
        clearTimeout(timer);
        timer = setTimeout(() => (armed.current = false), 1000);
      } else if (e.key === "/") {
        const search = document.querySelector<HTMLElement>("[data-search-focus]");
        if (search) {
          e.preventDefault();
          search.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [router]);
}

function AccountMenu() {
  const me = useMe();
  const logout = useLogout();
  const initial = me.data?.email.charAt(0).toUpperCase() ?? "?";
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label="Account menu"
        className="flex size-8 items-center justify-center rounded-full bg-surface-2 text-sm font-semibold text-text"
      >
        {initial}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-[60] min-w-52 rounded-card border border-border bg-surface-1 p-1.5 shadow-xl"
        >
          <p className="truncate px-2.5 py-2 text-xs text-text-muted">{me.data?.email ?? "Signed in"}</p>
          <DropdownMenu.Item asChild>
            <Link
              href="/app/settings"
              className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2"
            >
              <Settings size={14} aria-hidden /> Settings
            </Link>
          </DropdownMenu.Item>
          <DropdownMenu.Item
            onSelect={() => logout.mutate()}
            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2"
          >
            <LogOut size={14} aria-hidden /> Log out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function NavLinks({ pathname, vertical }: { pathname: string; vertical: boolean }) {
  return (
    <ul className={cn("flex", vertical ? "flex-col gap-1" : "justify-around")}>
      {NAV.map(({ href, label, icon: Icon, shortcut }) => {
        const active = isActive(pathname, href);
        return (
          <li key={href} className={vertical ? "" : "flex-1"}>
            <Link
              href={href}
              aria-current={active ? "page" : undefined}
              title={vertical ? `${label} (g ${shortcut})` : undefined}
              className={cn(
                "relative flex items-center gap-3 rounded-control px-3 py-2 text-sm font-medium",
                vertical ? "" : "flex-col gap-1 py-2.5 text-xs",
                active ? "text-text" : "text-text-muted hover:text-text",
              )}
            >
              {active ? (
                <motion.span
                  layoutId={vertical ? "nav-active-side" : "nav-active-bottom"}
                  aria-hidden
                  className="absolute inset-0 -z-0 rounded-control bg-surface-2"
                  transition={{ type: "spring", stiffness: 300, damping: 30 }}
                />
              ) : null}
              <Icon size={18} aria-hidden className={cn("relative", active && "text-accent")} />
              <span className="relative">{label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AppShell({ name, children }: { name: string; children: ReactNode }) {
  const pathname = usePathname();
  const connected = useLiveConnected();
  const reduced = useReducedMotion();
  useShortcuts();

  return (
    <LayoutGroup>
      <div className="min-h-dvh md:pl-52">
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-52 flex-col border-r border-border bg-background p-3 md:flex">
          <Link href="/app" className="mb-6 flex items-center gap-2 px-3 py-2 font-semibold">
            <span aria-hidden className="size-3 rounded-[3px] bg-accent" />
            {name}
          </Link>
          <nav aria-label="Main">
            <NavLinks pathname={pathname} vertical />
          </nav>
          <p className="mt-auto px-3 text-xs text-text-muted">
            <kbd className="font-mono">g</kbd> then <kbd className="font-mono">o</kbd> for Overview
          </p>
        </aside>

        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border bg-background/95 px-4">
          <Link href="/app" className="flex items-center gap-2 font-semibold md:invisible">
            <span aria-hidden className="size-3 rounded-[3px] bg-accent" />
            {name}
          </Link>
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-2 text-xs text-text-muted">
              <StatusDot
                status={connected ? "ok" : "idle"}
                label={connected ? "Live updates connected" : "Live updates not connected"}
              />
              {connected ? "Live" : "Offline"}
            </span>
            <AccountMenu />
          </div>
        </header>

        <motion.main
          key={pathname}
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: duration.base, ease }}
          className="mx-auto max-w-6xl px-4 pb-28 pt-6 md:pb-10"
        >
          {children}
        </motion.main>

        <nav
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-2 md:hidden"
        >
          <NavLinks pathname={pathname} vertical={false} />
        </nav>
      </div>
    </LayoutGroup>
  );
}
