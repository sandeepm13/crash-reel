"use client";

import dynamic from "next/dynamic";
import { useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, CommandChip } from "@/components/ui";
import { StaticBox } from "./static-box";
import { useInView } from "./use-in-view";

const BlackBox3D = dynamic(() => import("./black-box-3d"), { ssr: false });

const INSTALL_COMMAND = "curl -fsSL https://your-host/install.sh | sudo sh";

/** 3D only on wide screens, without reduced motion, once the page is idle. */
function useWants3D(): boolean {
  const reduced = useReducedMotion();
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide && !reduced;
}

export function Hero({ name }: { name: string }) {
  const wants3D = useWants3D();
  const [ready, setReady] = useState(false);
  const [ref, inView] = useInView<HTMLDivElement>(0.05);

  // The 3D bundle is the heaviest thing on the page. Load it on first interaction, or after
  // a few seconds, so it never competes with first paint or the first scroll.
  useEffect(() => {
    if (!wants3D) return;
    const start = () => setReady(true);
    const id = window.setTimeout(start, 6000);
    const events = ["pointerdown", "pointermove", "keydown", "scroll"] as const;
    for (const e of events) window.addEventListener(e, start, { once: true, passive: true });
    return () => {
      window.clearTimeout(id);
      for (const e of events) window.removeEventListener(e, start);
    };
  }, [wants3D]);

  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(ellipse_50%_60%_at_50%_0%,rgba(255,106,26,0.14),transparent)]"
      />
      <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 pb-20 pt-16 lg:grid-cols-2 lg:pt-24">
        <div>
          <p className="text-sm font-medium text-accent">{name}, a flight recorder for servers</p>
          <h1 className="mt-4 text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl lg:text-[3.5rem]">
            Your server crashed. Here&rsquo;s exactly why.
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-7 text-text-muted">
            Paste one command. {name} records your server quietly, and when something breaks it investigates
            and writes the answer in plain English.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button asChild size="lg">
              <Link href="/signup">Add your first server</Link>
            </Button>
            <Button asChild size="lg" variant="secondary">
              <a href="#replay">See a crash replay</a>
            </Button>
          </div>
          <CommandChip command={INSTALL_COMMAND} className="mt-8 max-w-xl" />
        </div>
        <div ref={ref} className="relative mx-auto aspect-[16/11] w-full max-w-xl">
          <StaticBox className="absolute inset-0 size-full" />
          {wants3D && ready ? (
            <div className="absolute inset-0">
              <BlackBox3D paused={!inView} />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
