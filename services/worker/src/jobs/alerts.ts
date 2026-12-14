import {
  hitRateLimit,
  decryptSecret,
  COLLECTIONS,
  incidentToContract,
  type AlertChannelDoc,
  type IncidentDoc,
  type ReportDoc,
  type ServerDoc,
} from "@blackbox/shared/server";
import { ObjectId } from "mongodb";
import { buildAlertMessage } from "../alerts/format.js";
import type { JobContext } from "./context.js";

export interface AlertsJobData {
  incidentId: string;
}

export interface AlertsOutcome {
  sent: number;
  skipped: number;
}

const SENT_MARK_SECONDS = 7 * 24 * 3600;

/**
 * Sends the incident's alert to each of the owner's enabled channels. Safe to retry: a channel
 * that already got it is remembered in Redis, so only the ones that failed are tried again.
 * Failures are thrown at the end so BullMQ retries with backoff.
 */
export async function processAlerts(ctx: JobContext, data: AlertsJobData): Promise<AlertsOutcome> {
  const incident = await ctx.db
    .collection<IncidentDoc>(COLLECTIONS.incidents)
    .findOne({ _id: new ObjectId(data.incidentId) });
  if (!incident) return { sent: 0, skipped: 0 };
  const [report, server] = await Promise.all([
    ctx.db.collection<ReportDoc>(COLLECTIONS.reports).findOne({ incidentId: incident._id }),
    ctx.db.collection<ServerDoc>(COLLECTIONS.servers).findOne({ _id: incident.serverId }),
  ]);
  if (!report || !server) return { sent: 0, skipped: 0 };

  const channels = await ctx.db
    .collection<AlertChannelDoc>(COLLECTIONS.alertChannels)
    .find({ userId: server.userId, enabled: true })
    .toArray();
  const contract = incidentToContract(incident);
  const message = buildAlertMessage({
    serverName: server.name,
    incident: contract,
    report,
    incidentId: data.incidentId,
    publicUrl: ctx.alerts.publicUrl,
  });

  const userId = server.userId.toHexString();
  let sent = 0;
  let skipped = 0;
  const failures: Array<{ channel: string; error: unknown }> = [];

  for (const channel of channels) {
    const sentKey = ctx.keys.alertSent(data.incidentId, channel._id.toHexString());
    if (await ctx.redis.exists(sentKey)) {
      skipped++;
      continue;
    }
    const limit = await hitRateLimit(
      ctx.redis,
      ctx.keys.alertsPerHour(userId),
      ctx.alerts.perHourPerUser,
      3600,
    );
    if (!limit.allowed) {
      ctx.logger.warn({ userId, incidentId: data.incidentId }, "alert not sent: hourly limit reached");
      ctx.metrics.alerts.inc({ type: channel.type, outcome: "rate_limited" });
      skipped++;
      continue;
    }
    try {
      // Decrypted here, used once, and never logged.
      const address = decryptSecret(channel.target, ctx.alerts.key);
      await ctx.alerts.deliver({ type: channel.type, address }, message, incident.severity);
      await ctx.redis.set(sentKey, "1", "EX", SENT_MARK_SECONDS);
      ctx.metrics.alerts.inc({ type: channel.type, outcome: "sent" });
      sent++;
    } catch (err) {
      ctx.metrics.alerts.inc({ type: channel.type, outcome: "failed" });
      ctx.logger.warn(
        { err: errorSummary(err), channelId: channel._id.toHexString(), type: channel.type },
        "alert delivery failed",
      );
      failures.push({ channel: channel.name, error: err });
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `${failures.length} alert channel(s) failed: ${failures.map((f) => f.channel).join(", ")}`,
    );
  }
  return { sent, skipped };
}

/** Error text without anything that could contain the webhook URL. */
function errorSummary(err: unknown): string {
  return err instanceof Error ? err.message.replace(/https?:\/\/\S+/g, "<url>") : "unknown error";
}

export interface TestAlertJobData {
  channelId: string;
}

/** The "Send test" button: one sample message to one channel, so users know it works before a crash. */
export async function processTestAlert(ctx: JobContext, data: TestAlertJobData): Promise<{ sent: boolean }> {
  const channel = await ctx.db
    .collection<AlertChannelDoc>(COLLECTIONS.alertChannels)
    .findOne({ _id: new ObjectId(data.channelId) });
  if (!channel) return { sent: false };
  const text = [
    "This is a test message. Your alert channel is connected.",
    "",
    `Real alerts name the server, say what happened and link to the full report: ${ctx.alerts.publicUrl}`,
  ].join("\n");
  const message = {
    subject: "Test alert",
    text,
    link: ctx.alerts.publicUrl,
    serverName: "test",
    headline: "Test alert",
    oneLineFix: "Nothing to fix.",
  };
  try {
    await ctx.alerts.deliver(
      { type: channel.type, address: decryptSecret(channel.target, ctx.alerts.key) },
      message,
      "info",
    );
    ctx.metrics.alerts.inc({ type: channel.type, outcome: "test_sent" });
    return { sent: true };
  } catch (err) {
    ctx.metrics.alerts.inc({ type: channel.type, outcome: "test_failed" });
    ctx.logger.warn(
      { err: errorSummary(err), channelId: data.channelId, type: channel.type },
      "test alert failed",
    );
    // Not rethrown: a test is one-shot, and retrying would spam the channel.
    return { sent: false };
  }
}
