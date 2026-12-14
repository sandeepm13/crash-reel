"use client";

import { Inbox } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardText,
  CardTitle,
  CommandChip,
  Dialog,
  DialogContent,
  DialogTrigger,
  EmptyState,
  NumberTicker,
  Skeleton,
  Sparkline,
  StatusDot,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  useToast,
} from "@/components/ui";
import { cpuSeries } from "@/lib/sample-data";

const COLORS = [
  ["background", "#07080A"],
  ["surface-1", "#0E1013"],
  ["surface-2", "#15181D"],
  ["border", "#22262D"],
  ["text", "#EDEFF2"],
  ["text-muted", "#8B929C"],
  ["accent", "#FF6A1A"],
  ["ok", "#2FD27E"],
  ["warn", "#F7B32B"],
  ["danger", "#FF4D4F"],
  ["info", "#4DA3FF"],
] as const;

const SIZES = ["text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl", "text-3xl", "text-4xl"];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <h2 className="border-b border-border pb-2 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function DesignGallery() {
  const toast = useToast();
  const [n, setN] = useState(42);
  return (
    <main className="mx-auto max-w-5xl space-y-12 px-6 py-12">
      <h1 className="text-3xl font-semibold">Design system</h1>

      <Section title="Colour">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {COLORS.map(([name, hex]) => (
            <div key={name} className="rounded-control border border-border p-2">
              <div className="h-10 rounded-md border border-border" style={{ background: hex }} />
              <p className="mt-2 text-xs font-medium">{name}</p>
              <p className="font-mono text-xs text-text-muted">{hex}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Type (Geist Sans and Geist Mono)">
        {SIZES.map((s) => (
          <p key={s} className={s}>
            {s}: The server went quiet at 03:14
          </p>
        ))}
        <p className="font-mono text-sm">mono: 1,234,567 | 98.6% | 03:14:07</p>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Section>

      <Section title="Badges and status">
        <div className="flex flex-wrap items-center gap-3">
          <Badge>Neutral</Badge>
          <Badge tone="accent">Accent</Badge>
          <Badge tone="ok">Online</Badge>
          <Badge tone="warn">Degraded</Badge>
          <Badge tone="danger">Crashed</Badge>
          <Badge tone="info">Info</Badge>
          <StatusDot status="ok" pulse label="Online" />
          <StatusDot status="warn" label="Warning" />
          <StatusDot status="danger" pulse label="Crashed" />
          <StatusDot status="idle" label="Idle" />
        </div>
      </Section>

      <Section title="Cards, numbers, sparkline">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardTitle>CPU</CardTitle>
            <p className="mt-2 text-3xl font-semibold">
              <NumberTicker value={n} suffix="%" />
            </p>
            <Sparkline values={cpuSeries(60)} label="CPU over the last 5 minutes" className="mt-3" />
            <Button
              className="mt-3"
              size="sm"
              variant="secondary"
              onClick={() => setN(Math.round(Math.random() * 100))}
            >
              Change value
            </Button>
          </Card>
          <Card>
            <CardTitle>Plain card</CardTitle>
            <CardText>One surface, one 1px border, 10px corners.</CardText>
          </Card>
        </div>
      </Section>

      <Section title="Command chip">
        <CommandChip command="curl -fsSL https://example.com/install.sh | sudo sh" />
      </Section>

      <Section title="Tabs, tooltip, dialog, toast">
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">Overview</TabsTrigger>
            <TabsTrigger value="b">Logs</TabsTrigger>
          </TabsList>
          <TabsContent value="a">Overview content</TabsContent>
          <TabsContent value="b">Logs content</TabsContent>
        </Tabs>
        <div className="flex flex-wrap gap-3">
          <Tooltip content="Shows on hover and focus">
            <Button variant="secondary">Hover me</Button>
          </Tooltip>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="secondary">Open dialog</Button>
            </DialogTrigger>
            <DialogContent title="Delete server?" description="Its history will be removed." />
          </Dialog>
          <Button variant="secondary" onClick={() => toast("Saved", "ok")}>
            Show toast
          </Button>
        </div>
      </Section>

      <Section title="Skeleton and empty state">
        <div className="space-y-2">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </div>
        <EmptyState
          icon={<Inbox size={28} aria-hidden />}
          title="No servers yet"
          description="Add your first server to start recording."
          action={<Button>Add a server</Button>}
        />
      </Section>
    </main>
  );
}
