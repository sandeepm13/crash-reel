import type { v1 } from "@blackbox/shared";
import { createTransport, type Transporter } from "nodemailer";
import { discordBody, slackBody, type AlertMessage } from "./format.js";

export interface Target {
  type: "discord" | "slack" | "email";
  /** The decrypted webhook URL or email address. */
  address: string;
}

export type Deliver = (target: Target, message: AlertMessage, severity: v1.Severity) => Promise<void>;

/** Webhooks come from users, so only the real chat hosts are allowed (no calls to internal addresses). */
const WEBHOOK_HOSTS: Record<"discord" | "slack", RegExp> = {
  discord: /^(?:(?:canary|ptb)\.)?discord(?:app)?\.com$/,
  slack: /^hooks\.slack\.com$/,
};

export class DeliveryError extends Error {
  override name = "DeliveryError";
}

export function assertWebhookUrl(type: "discord" | "slack", address: string): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new DeliveryError(`the ${type} webhook URL is not a valid URL`);
  }
  if (url.protocol !== "https:" || !WEBHOOK_HOSTS[type].test(url.hostname)) {
    throw new DeliveryError(`the ${type} webhook URL must be an https URL on the official ${type} host`);
  }
  return url;
}

export interface DeliverOptions {
  fetch?: typeof fetch;
  /** Absent when SMTP_HOST is not set: email channels then fail with a clear message. */
  mail?: Pick<Transporter, "sendMail">;
  mailFrom: string;
  timeoutMs?: number;
}

export function createDeliver(options: DeliverOptions): Deliver {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  async function postJson(url: URL, body: unknown): Promise<void> {
    const response = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error", // a redirect could point somewhere the host check didn't cover
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new DeliveryError(`webhook answered HTTP ${response.status}`);
  }

  return async (target, message, severity) => {
    switch (target.type) {
      case "discord":
        return postJson(assertWebhookUrl("discord", target.address), discordBody(message, severity));
      case "slack":
        return postJson(assertWebhookUrl("slack", target.address), slackBody(message, severity));
      case "email": {
        if (!options.mail) throw new DeliveryError("email alerts are not configured (SMTP_HOST is not set)");
        await options.mail.sendMail({
          from: options.mailFrom,
          to: target.address,
          subject: message.subject,
          text: message.text,
        });
        return;
      }
    }
  };
}

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string | undefined;
  pass?: string | undefined;
}

export function createSmtpTransport(smtp: SmtpSettings): Transporter {
  return createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    ...(smtp.user && smtp.pass ? { auth: { user: smtp.user, pass: smtp.pass } } : {}),
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });
}
