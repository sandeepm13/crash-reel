import type { Page } from "@playwright/test";

export const SERVER_ID = "665f1c2a9b1e8a0012345678";
const NOW = () => new Date().toISOString();

export function summary(status: "online" | "pending" | "offline" = "online") {
  return {
    id: SERVER_ID,
    name: "web-1",
    status,
    createdAt: NOW(),
    lastSeenAt: status === "pending" ? undefined : NOW(),
    openIncidents: 0,
    latest:
      status === "pending"
        ? undefined
        : { t: NOW(), cpu: 12, memUsedPct: 43, swapUsedPct: 0, diskUsedPct: 61, load1: 0.4 },
  };
}

type Handler = (url: URL, method: string, body: unknown) => { status?: number; json: unknown } | undefined;

/** Signs the browser in (the route guard only needs the cookie) and answers api calls from `handler`. */
export async function mockApi(page: Page, handler: Handler) {
  await page.context().addCookies([{ name: "bb_session", value: "test", url: "http://localhost:3100" }]);
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
    const common = handler(url, req.method(), body);
    const answer =
      common ??
      (url.pathname === "/api/auth/me"
        ? { json: { id: "665f1c2a9b1e8a0012345600", email: "me@example.com", createdAt: NOW() } }
        : url.pathname === "/api/servers"
          ? { json: { servers: [summary()] } }
          : url.pathname.endsWith("/incidents")
            ? { json: { incidents: [] } }
            : { status: 404, json: { error: { code: "not_found", message: "Not found" } } });
    await route.fulfill({
      status: answer.status ?? 200,
      contentType: "application/json",
      body: JSON.stringify(answer.json),
    });
  });
}
