import { describe, expect, it, vi } from "vitest";
import { DeliveryError, assertWebhookUrl, createDeliver } from "./deliver.js";
import { buildAlertMessage, discordBody, reportLink, slackBody } from "./format.js";

const message = buildAlertMessage({
  serverName: "web-01",
  incident: { title: "crashlab.service was killed (out of memory)", severity: "critical" },
  report: {
    whatHappened: "Linux stopped node because the server ran out of memory.",
    fixNow: [{ text: "Start the service again so your site is back up." }],
  },
  incidentId: "65f0c0ffee0000000000a001",
  publicUrl: "https://blackbox.example.com/",
});

describe("alert message", () => {
  it("has the server, what happened, one fix line and a link", () => {
    expect(message.text).toContain("web-01: crashlab.service was killed");
    expect(message.text).toContain("ran out of memory");
    expect(message.text).toContain("First fix: Start the service again");
    expect(message.link).toBe("https://blackbox.example.com/app/incidents/65f0c0ffee0000000000a001");
    expect(message.subject).toBe("[web-01] crashlab.service was killed (out of memory)");
  });

  it("builds links without double slashes", () => {
    expect(reportLink("http://localhost:3000///", "abc")).toBe("http://localhost:3000/app/incidents/abc");
  });

  it("stays within Discord and Slack limits and blocks mass mentions and markup", () => {
    const long = buildAlertMessage({
      serverName: "s",
      incident: { title: "@everyone <b>x</b> & more", severity: "warning" },
      report: { whatHappened: "w".repeat(5000), fixNow: [{ text: "f" }] },
      incidentId: "i",
      publicUrl: "https://x.test",
    });
    const discord = discordBody(long, "warning");
    expect(discord.content.length).toBeLessThanOrEqual(2000);
    expect(discord.content).not.toContain("@everyone");
    expect(discord.allowed_mentions).toEqual({ parse: [] });
    const slack = slackBody(long, "warning");
    expect(slack.text).toContain("&lt;b&gt;");
    expect(slack.text).not.toContain("<b>");
  });
});

describe("webhook url check", () => {
  it.each([
    ["discord", "https://discord.com/api/webhooks/1/abc"],
    ["slack", "https://hooks.slack.com/services/T0/B0/xyz"],
  ] as const)("accepts a real %s webhook", (type, url) => {
    expect(assertWebhookUrl(type, url).href).toBe(url);
  });

  it.each([
    ["discord", "http://discord.com/api/webhooks/1/abc"],
    ["discord", "https://127.0.0.1/api/webhooks/1/abc"],
    ["discord", "https://discord.com.evil.test/x"],
    ["slack", "https://169.254.169.254/latest"],
    ["slack", "not a url"],
  ] as const)("rejects %s %s", (type, url) => {
    expect(() => assertWebhookUrl(type, url)).toThrow(DeliveryError);
  });
});

describe("delivery", () => {
  const ok = () => new Response(null, { status: 204 });

  it("posts JSON to a Discord webhook without following redirects", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok());
    await createDeliver({ fetch: fetchMock, mailFrom: "a@b.test" })(
      { type: "discord", address: "https://discord.com/api/webhooks/1/abc" },
      message,
      "critical",
    );
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://discord.com/api/webhooks/1/abc");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
    });
    expect(JSON.parse(init.body).content).toContain("web-01");
  });

  it("posts to Slack", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok());
    await createDeliver({ fetch: fetchMock, mailFrom: "a@b.test" })(
      { type: "slack", address: "https://hooks.slack.com/services/T/B/x" },
      message,
      "warning",
    );
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).text).toContain("web-01");
  });

  it("fails on a non-2xx answer and never calls a disallowed host", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("no", { status: 429 }));
    const deliver = createDeliver({ fetch: fetchMock, mailFrom: "a@b.test" });
    await expect(
      deliver({ type: "slack", address: "https://hooks.slack.com/services/T/B/x" }, message, "info"),
    ).rejects.toThrow(/HTTP 429/);
    fetchMock.mockClear();
    await expect(
      deliver({ type: "slack", address: "https://internal.local/x" }, message, "info"),
    ).rejects.toThrow(DeliveryError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends email through SMTP settings", async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    await createDeliver({ mail: { sendMail }, mailFrom: "Blackbox <a@b.test>" })(
      { type: "email", address: "me@example.com" },
      message,
      "critical",
    );
    expect(sendMail).toHaveBeenCalledWith({
      from: "Blackbox <a@b.test>",
      to: "me@example.com",
      subject: message.subject,
      text: message.text,
    });
  });

  it("explains when email is not configured", async () => {
    await expect(
      createDeliver({ mailFrom: "x" })({ type: "email", address: "me@example.com" }, message, "info"),
    ).rejects.toThrow(/SMTP_HOST/);
  });
});
