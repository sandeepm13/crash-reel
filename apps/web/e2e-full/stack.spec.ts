import { expect, test } from "@playwright/test";
import { enroll, sendBatch, sendDiscovery, sendOomCrash } from "./fake-agent";

// How long the fake agent streams before it "crashes". 60 s for the full run, shorter for a quick check.
const STREAM_SECONDS = Number(process.env.E2E_STREAM_SECONDS ?? 60);

test("a server enrolls, streams, crashes, and the user gets a report and a replay", async ({ page }) => {
  // 1. Sign up and add a server in the browser, exactly as a user would.
  await page.goto("/signup");
  await page.getByLabel("Email").fill(`e2e-${Date.now()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-9");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/app**");

  await page.goto("/app/servers/new");
  await page.getByLabel("Server name").fill("e2e-web-01");
  await page.getByRole("button", { name: "Continue" }).click();
  const command = await page
    .getByText(/--token \S+/)
    .first()
    .innerText();
  const token = /--token (\S+)/.exec(command)?.[1];
  expect(token, "the install command carries the enrollment token").toBeTruthy();

  // 2. The fake agent enrolls and starts streaming; the page notices without a reload.
  const { serverId, apiKey } = await enroll(token!);
  await sendDiscovery(serverId, apiKey);
  await sendBatch(serverId, apiKey, 0);
  await expect(page.getByText("You're all set")).toBeVisible({ timeout: 30_000 });

  // 3. Keep streaming (a slowly leaking process) while we look at the live charts.
  let step = 1;
  const streaming = (async () => {
    for (let t = 0; t < STREAM_SECONDS; t += 3) {
      await new Promise((r) => setTimeout(r, 3000));
      await sendBatch(serverId, apiKey, step++, 5);
    }
  })();
  await page.goto(`/app/servers/${serverId}`);
  await expect(page.getByRole("heading", { name: "e2e-web-01" })).toBeVisible();
  await expect(page.getByText("Online", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const metricsUrl = `/api/servers/${serverId}/metrics`;
  const count = async () =>
    ((await (await page.request.get(metricsUrl)).json()) as { points: unknown[] }).points.length;
  const before = await count();
  await expect.poll(count, { timeout: 30_000 }).toBeGreaterThan(before);

  await streaming;

  // 4. The crash: an incident appears live and a rule-based report is attached.
  await sendOomCrash(serverId, apiKey);
  await page.getByRole("tab", { name: "Incidents" }).click();
  await page.getByRole("link", { name: /was killed \(out of memory\)/ }).click({ timeout: 30_000 });
  await expect(page.getByText("Rule match, high confidence")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Fix it now", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Copy command" }).first().click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();

  // 5. Feedback saves, and the replay opens.
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByText("You said this explanation was correct.")).toBeVisible();
  await expect(page.getByRole("slider", { name: "Replay position" })).toBeVisible();
});
