import type { v1 } from "@blackbox/shared";

export interface AlertMessage {
  subject: string;
  /** Plain text, used for email and as the base of the chat messages. */
  text: string;
  link: string;
  serverName: string;
  headline: string;
  oneLineFix: string;
}

const DISCORD_LIMIT = 2_000;
const SLACK_LIMIT = 3_000;

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

export function reportLink(publicUrl: string, incidentId: string): string {
  return `${publicUrl.replace(/\/+$/, "")}/app/incidents/${incidentId}`;
}

/** Short on purpose: server, what happened, the first fix, and where to read the rest. */
export function buildAlertMessage(input: {
  serverName: string;
  incident: Pick<v1.Incident, "title" | "severity">;
  report: Pick<v1.ReportContent, "whatHappened" | "fixNow">;
  incidentId: string;
  publicUrl: string;
}): AlertMessage {
  const link = reportLink(input.publicUrl, input.incidentId);
  const headline = oneLine(input.incident.title);
  const oneLineFix = clip(
    oneLine(input.report.fixNow[0]?.text ?? "Open the report for the steps to fix this."),
    200,
  );
  const what = clip(oneLine(input.report.whatHappened), 400);
  const subject = clip(`[${input.serverName}] ${headline}`, 150);
  const text = [
    `${input.serverName}: ${headline}`,
    "",
    what,
    "",
    `First fix: ${oneLineFix}`,
    "",
    `Full report: ${link}`,
  ].join("\n");
  return { subject, text, link, serverName: input.serverName, headline, oneLineFix };
}

const ICON: Record<v1.Severity, string> = { critical: "🔴", warning: "🟠", info: "🔵" };

/** Discord escapes nothing in webhook content, so @everyone must be neutralised. */
const defang = (text: string): string => text.replace(/@(everyone|here)/g, "@​$1");

export function discordBody(
  message: AlertMessage,
  severity: v1.Severity,
): { content: string; allowed_mentions: { parse: [] } } {
  return {
    content: clip(defang(`${ICON[severity]} ${message.text}`), DISCORD_LIMIT),
    allowed_mentions: { parse: [] },
  };
}

export function slackBody(message: AlertMessage, severity: v1.Severity): { text: string } {
  // Slack treats <, > and & as markup; escaping stops evidence text from becoming links.
  const escaped = message.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return { text: clip(`${ICON[severity]} ${escaped}`, SLACK_LIMIT) };
}
