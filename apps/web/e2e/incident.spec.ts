import { expect, test, type Page } from "@playwright/test";
import { mockApi, SERVER_ID } from "./helpers";

const INCIDENT_ID = "665f1c2a9b1e8a0012345999";
const BASE = Date.parse("2026-06-01T14:00:00Z");
const CRASH = BASE + 8 * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const FIX_COMMAND = "sudo systemctl restart crashlab";

const incident = {
  id: INCIDENT_ID,
  serverId: SERVER_ID,
  kind: "crash",
  title: "crashlab was killed for using too much memory",
  severity: "critical",
  status: "open",
  startedAt: iso(CRASH),
  window: { from: iso(BASE), to: iso(BASE + 10 * 60_000) },
};

const report = {
  id: "665f1c2a9b1e8a0012345998",
  incidentId: INCIDENT_ID,
  source: "rule",
  ruleId: "oom_kill",
  confidence: "high",
  createdAt: iso(CRASH + 5000),
  whatHappened: "The server ran out of memory, so Linux stopped crashlab.",
  why: ["crashlab kept growing until nothing was left."],
  evidenceLines: [
    { source: "kernel_log", text: "Out of memory: Killed process 812 (node)", t: iso(CRASH) },
    { source: "disk", text: "disk 61% used" },
  ],
  fixNow: [{ text: "Restart the service.", command: FIX_COMMAND }],
  prevent: "Set a memory limit for the service.",
};

const evidence = {
  serverId: SERVER_ID,
  crash: { kind: "oom_kill", target: "crashlab", at: iso(CRASH) },
  collectedAt: iso(CRASH + 3000),
  checks: [{ id: "memory", ok: false, durationMs: 4, facts: { free_mb: 12 }, raw: "MemAvailable: 12 MB" }],
};

const replay = {
  incident,
  window: incident.window,
  metrics: Array.from({ length: 121 }, (_, i) => ({
    t: iso(BASE + i * 5000),
    cpu: 20 + (i % 10),
    memUsedPct: Math.min(99, 30 + i * 0.55),
    swapUsedPct: 0,
    diskUsedPct: 61,
    load1: 1,
    netInKb: 1,
    netOutKb: 1,
  })),
  processes: [{ t: iso(BASE), top: [{ name: "node", pid: 812, cpu: 40, memMb: 900 }] }],
  logs: Array.from({ length: 40 }, (_, i) => ({
    t: iso(BASE + i * 12_000),
    source: "crashlab",
    level: i === 39 ? "error" : "info",
    line: i === 39 ? "FATAL: heap out of memory" : `request ${i} ok`,
  })),
  logsTruncated: false,
};

async function open(page: Page, opts: { withReport?: boolean; query?: string } = {}) {
  const withReport = opts.withReport ?? true;
  let feedbackBody: unknown;
  let calls = 0;
  await mockApi(page, (url, method, body) => {
    if (url.pathname === `/api/incidents/${INCIDENT_ID}/replay`) return { json: replay };
    if (url.pathname === `/api/incidents/${INCIDENT_ID}/feedback` && method === "POST") {
      feedbackBody = body;
      return { json: { report: { ...report, feedback: { ...(body as object), at: iso(Date.now()) } } } };
    }
    if (url.pathname === `/api/incidents/${INCIDENT_ID}`) {
      calls += 1;
      // Without a report the first answer is "still writing"; later ones carry it (the page polls).
      const ready = withReport || calls > 1;
      return { json: { incident, serverName: "web-1", evidence, ...(ready ? { report } : {}) } };
    }
    return undefined;
  });
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://localhost:3100" });
  await page.goto(`/app/incidents/${INCIDENT_ID}${opts.query ?? ""}`);
  return { feedback: () => feedbackBody };
}

test("report sections, copy button and raw evidence", async ({ page }) => {
  await open(page);
  await expect(page.getByText("Rule match, high confidence")).toBeVisible();
  for (const heading of ["What happened", "Why", "Fix it now", "Prevent it", "Raw evidence", "Feedback"]) {
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  }
  await expect(page.getByText("The server ran out of memory")).toBeVisible();
  await expect(page.getByText("Kernel log")).toBeVisible();

  await page.getByRole("button", { name: "Copy command" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(FIX_COMMAND);

  const details = page.locator("details");
  await expect(details).not.toHaveAttribute("open", "");
  await details.locator("summary").click();
  await expect(page.getByText("MemAvailable: 12 MB")).toBeVisible();
});

test("feedback is sent", async ({ page }) => {
  const sent = await open(page);
  await page.getByRole("button", { name: "No", exact: true }).click();
  await page.getByLabel("Optional comment").fill("It was a leak, not the load.");
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByText("You said this explanation was not correct.")).toBeVisible();
  expect(sent.feedback()).toEqual({ helpful: false, comment: "It was a leak, not the load." });
});

test("an AI report that is still being written appears by itself", async ({ page }) => {
  await open(page, { withReport: false });
  await expect(page.getByText("Analysing the evidence…")).toBeVisible();
  await expect(page.getByText("The server ran out of memory")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("analysing")).toHaveCount(0);
});

test("the playhead starts at the crash and moves from the keyboard", async ({ page }) => {
  await open(page);
  const slider = page.getByRole("slider", { name: "Replay position" });
  await expect(slider).toHaveAttribute("aria-valuenow", "480");
  await expect(slider).toHaveAttribute("aria-valuetext", /memory \d+%/);

  await slider.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuenow", "475");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuenow", "415");
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuenow", "420");

  await page.keyboard.press("Home");
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
});

test("opening with ?t= starts the playhead at that second", async ({ page }) => {
  await open(page, { query: `?t=${encodeURIComponent(iso(BASE + 125_000))}` });
  await expect(page.getByRole("slider", { name: "Replay position" })).toHaveAttribute("aria-valuenow", "125");
});
