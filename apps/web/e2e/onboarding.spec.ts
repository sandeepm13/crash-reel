import { expect, test } from "@playwright/test";
import { mockApi, summary, SERVER_ID } from "./helpers";

const INSTALL = "curl -fsSL http://localhost:4100/install.sh | sudo sh -s -- --token abc123";

test("name, install command, waiting, then connected with discovered services", async ({ page }) => {
  let connected = false;
  await mockApi(page, (url, method) => {
    if (url.pathname === "/api/servers" && method === "POST") {
      return {
        status: 201,
        json: {
          server: summary("pending"),
          enrollment: {
            token: "abc123",
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            installCommand: INSTALL,
          },
        },
      };
    }
    if (url.pathname === `/api/servers/${SERVER_ID}`) {
      return {
        json: connected
          ? {
              ...summary("online"),
              discovered: {
                at: new Date().toISOString(),
                services: [{ name: "nginx", unit: "nginx.service", state: "running" }],
                containers: [],
                ports: [{ port: 443, protocol: "tcp", process: "nginx" }],
                software: [{ name: "nginx", version: "1.24", logPaths: ["/var/log/nginx/error.log"] }],
              },
            }
          : summary("pending"),
      };
    }
    return undefined;
  });

  await page.goto("/app/servers/new");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "short name" })).toBeVisible();

  await page.getByLabel("Server name").fill("web-1");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText(INSTALL)).toBeVisible();
  await expect(page.getByText("Listening for the agent")).toBeVisible();

  connected = true;
  await expect(page.getByText("web-1 is connected.")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("nginx.service").or(page.getByText("443/tcp"))).toBeVisible();
  await expect(page.getByText("We'll tell you when something breaks.")).toBeVisible();
});
