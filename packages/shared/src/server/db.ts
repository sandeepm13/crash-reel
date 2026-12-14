import type { ObjectId } from "mongodb";
import type { v1 } from "../index.js";

export const COLLECTIONS = {
  users: "users",
  servers: "servers",
  metrics: "metrics",
  processes: "processes",
  logs: "logs",
  incidents: "incidents",
  evidence: "evidence",
  reports: "reports",
  alertChannels: "alertChannels",
  processedJobs: "processedJobs",
} as const;

export interface UserDoc {
  _id: ObjectId;
  /** Lower-case; unique. */
  email: string;
  /** bcrypt hash; the password itself is never stored or logged. */
  passwordHash: string;
  createdAt: Date;
}

export interface ServerDoc {
  _id: ObjectId;
  userId: ObjectId;
  name: string;
  status: v1.ServerStatus;
  /** SHA-256 of the API key; the key itself is never stored. */
  keyHash?: string;
  enrollTokenHash?: string;
  enrollExpiresAt?: Date;
  hostname?: string;
  os?: v1.EnrollRequest["os"];
  agentVersion?: string;
  discovered?: Omit<v1.Discovery, "serverId" | "sentAt"> & { at: Date };
  lastSeenAt?: Date;
  createdAt: Date;
}

/** Time-series point (collection "metrics"). meta holds the series key. */
export interface MetricDoc {
  t: Date;
  meta: { serverId: ObjectId };
  cpu: number;
  memUsedPct: number;
  swapUsedPct: number;
  diskUsedPct: number;
  load1: number;
  netInKb: number;
  netOutKb: number;
}

export interface ProcessDoc {
  t: Date;
  meta: { serverId: ObjectId };
  top: v1.TopProcess[];
}

/** A normal collection, because time-series collections can't have a text index. */
export interface LogDoc {
  _id: ObjectId;
  t: Date;
  serverId: ObjectId;
  source: string;
  level: v1.LogLevel;
  /** Level as a number (debug 0 .. fatal 4), so "this level and above" is one indexed $gte. */
  sev: number;
  line: string;
}

export const LOG_SEVERITY: Record<v1.LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3, fatal: 4 };

export interface IncidentDoc {
  _id: ObjectId;
  serverId: ObjectId;
  kind: "crash" | "threshold";
  title: string;
  severity: v1.Severity;
  status: "open" | "resolved";
  startedAt: Date;
  resolvedAt?: Date;
  window: { from: Date; to: Date };
  evidenceId?: ObjectId;
  reportId?: ObjectId;
  /** Threshold incidents: which metric rule, and when it last breached (for auto-resolve). */
  rule?: string;
  lastBreachAt?: Date;
  /** Threshold incidents: the value that crossed the line, and for error storms the source. */
  trigger?: { value: number; source?: string };
}

export interface EvidenceDoc {
  _id: ObjectId;
  incidentId: ObjectId;
  serverId: ObjectId;
  crash: Omit<v1.Crash, "at"> & { at: Date };
  checks: v1.CheckResult[];
  collectedAt: Date;
  receivedAt: Date;
}

export interface ReportDoc extends v1.ReportContent {
  _id: ObjectId;
  incidentId: ObjectId;
  source: "rule" | "ai";
  ruleId?: string;
  confidence: v1.Confidence;
  createdAt: Date;
  feedback?: v1.Feedback & { at: Date };
}

/** Where alerts go. The target (webhook URL or email address) is stored encrypted. */
export interface AlertChannelDoc {
  _id: ObjectId;
  userId: ObjectId;
  type: "discord" | "slack" | "email";
  name: string;
  enabled: boolean;
  /** AES-256-GCM, see secrets.ts. Decrypted only at the moment of sending. */
  target: string;
  /** Last 4 characters of the target, shown in the dashboard to tell channels apart. */
  last4: string;
  createdAt: Date;
}

/** Maps a stored report to the wire shape. */
export function reportToContract(doc: ReportDoc): v1.Report {
  return {
    id: doc._id.toHexString(),
    incidentId: doc.incidentId.toHexString(),
    source: doc.source,
    ...(doc.ruleId ? { ruleId: doc.ruleId } : {}),
    confidence: doc.confidence,
    createdAt: doc.createdAt.toISOString(),
    whatHappened: doc.whatHappened,
    why: doc.why,
    evidenceLines: doc.evidenceLines,
    fixNow: doc.fixNow,
    prevent: doc.prevent,
    ...(doc.feedback ? { feedback: { ...doc.feedback, at: doc.feedback.at.toISOString() } } : {}),
  };
}

/** Maps a stored incident to the wire shape (ids as hex strings, ISO times). */
export function incidentToContract(doc: IncidentDoc): v1.Incident {
  return {
    id: doc._id.toHexString(),
    serverId: doc.serverId.toHexString(),
    kind: doc.kind,
    title: doc.title,
    severity: doc.severity,
    status: doc.status,
    startedAt: doc.startedAt.toISOString(),
    ...(doc.resolvedAt ? { resolvedAt: doc.resolvedAt.toISOString() } : {}),
    window: { from: doc.window.from.toISOString(), to: doc.window.to.toISOString() },
    ...(doc.evidenceId ? { evidenceId: doc.evidenceId.toHexString() } : {}),
    ...(doc.reportId ? { reportId: doc.reportId.toHexString() } : {}),
    ...(doc.rule ? { rule: doc.rule } : {}),
  };
}
