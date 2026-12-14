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
