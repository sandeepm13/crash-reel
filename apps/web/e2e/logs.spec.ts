import { expect, test } from "@playwright/test";
import { mockApi, summary, SERVER_ID } from "./helpers";

test("log filters change the query sent to the api", async ({ page }) => {
  const seen: string[] = [];
  await mockApi(page, (url) => {
    if (url.pathname === `/api/servers/${SERVER_ID}`) return { json: summary() };
    if (url.pathname === `/api/servers/${SERVER_ID}/log-sources`)
      return { json: { sources: ["nginx", "syslog"] } };
    if (url.pathname === `/api/servers/${SERVER_ID}/logs`) {
      seen.push(url.search);
      const t = new Date().toISOString();
      return {
        json: {
          lines: [
            {
              id: "665f1c2a9b1e8a0012345601",
              t,
              source: "nginx",
              level: "error",
              line: "upstream timed out",
            },
            { id: "665f1c2a9b1e8a0012345602", t, source: "syslog", level: "info", line: "session opened" },
          ],
        },
      };
    }
    return undefined;
  });

  await page.goto(`/app/servers/${SERVER_ID}`);
  await page.getByRole("tab", { name: "Logs" }).click();
  await expect(page.getByText("upstream timed out")).toBeVisible();

  await page.getByLabel("Log source").selectOption("nginx");
  await expect.poll(() => seen.at(-1)).toContain("source=nginx");

  await page.getByLabel("Minimum level").selectOption("error");
  await expect.poll(() => seen.at(-1)).toContain("level=error");

  await page.keyboard.press("Escape");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("/");
  await expect(page.getByLabel("Search logs")).toBeFocused();
  await page.keyboard.type("timed");
  await expect.poll(() => seen.at(-1)).toContain("q=timed");
});
