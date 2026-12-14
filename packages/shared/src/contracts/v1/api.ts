import { z } from "zod";
import { IsoDateTime, ObjectIdString, ServerStatus } from "./common.js";
import { DiscoverySchema } from "./discovery.js";
import { LogLevelSchema, LogLineSchema, ProcessSnapshotSchema } from "./batch.js";
import { EvidenceBundleSchema } from "./evidence.js";
import { FeedbackSchema, IncidentSchema, IncidentStatusSchema, ReportSchema } from "./incident.js";

// Request and response shapes of the dashboard API (services/api). The web app uses the same
// schemas, so both sides always agree.

// --- Auth ----------------------------------------------------------------------------------

/** bcrypt only reads the first 72 bytes, so longer passwords are refused instead of silently cut. */
export const PasswordSchema = z
  .string()
  .min(10, "must be at least 10 characters")
  .refine((p) => new TextEncoder().encode(p).length <= 72, { message: "must be at most 72 bytes" })
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), { message: "must contain a letter and a digit" });

const EmailSchema = z
  .email()
  .max(254)
  .transform((e) => e.trim().toLowerCase());

export const SignupRequestSchema = z.object({ email: EmailSchema, password: PasswordSchema });
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

/** Login does not re-check strength: old accounts must still be able to sign in. */
export const LoginRequestSchema = z.object({ email: EmailSchema, password: z.string().min(1).max(200) });
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: PasswordSchema,
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const UserSchema = z.object({ id: ObjectIdString, email: z.string(), createdAt: IsoDateTime });
export type User = z.infer<typeof UserSchema>;

// --- Servers -------------------------------------------------------------------------------

export const CreateServerRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[\w .-]+$/, "use letters, digits, spaces, dots, dashes and underscores"),
});
export type CreateServerRequest = z.infer<typeof CreateServerRequestSchema>;

export const LatestMetricsSchema = z.object({
  t: IsoDateTime,
  cpu: z.number(),
  memUsedPct: z.number(),
  swapUsedPct: z.number(),
  diskUsedPct: z.number(),
  load1: z.number(),
});
export type LatestMetrics = z.infer<typeof LatestMetricsSchema>;

export const ServerSummarySchema = z.object({
  id: ObjectIdString,
  name: z.string(),
  status: ServerStatus,
  hostname: z.string().optional(),
  os: z.object({ name: z.string(), version: z.string(), kernel: z.string() }).optional(),
  agentVersion: z.string().optional(),
  lastSeenAt: IsoDateTime.optional(),
  createdAt: IsoDateTime,
  /** Only for servers that have not enrolled yet: when the install command stops working. */
  enrollExpiresAt: IsoDateTime.optional(),
  latest: LatestMetricsSchema.optional(),
  openIncidents: z.number().int().min(0),
});
export type ServerSummary = z.infer<typeof ServerSummarySchema>;

export const ServerDetailSchema = ServerSummarySchema.extend({
  discovered: DiscoverySchema.omit({ serverId: true, sentAt: true }).extend({ at: IsoDateTime }).optional(),
});
export type ServerDetail = z.infer<typeof ServerDetailSchema>;

/** The enrollment token is shown once; only its hash is stored. */
export const EnrollmentSchema = z.object({
  token: z.string(),
  expiresAt: IsoDateTime,
  installCommand: z.string(),
});
export type Enrollment = z.infer<typeof EnrollmentSchema>;

export const CreateServerResponseSchema = z.object({
  server: ServerSummarySchema,
  enrollment: EnrollmentSchema,
});
export type CreateServerResponse = z.infer<typeof CreateServerResponseSchema>;

// --- Metrics and logs ----------------------------------------------------------------------

export const MetricsQuerySchema = z.object({
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  /** Wanted bucket size in seconds; the server raises it when the range would give too many points. */
  step: z.coerce.number().int().min(5).max(86_400).optional(),
});
export type MetricsQuery = z.infer<typeof MetricsQuerySchema>;

export const StatSchema = z.object({ avg: z.number(), max: z.number() });
export const MetricBucketSchema = z.object({
  t: IsoDateTime,
  cpu: StatSchema,
  memUsedPct: StatSchema,
  swapUsedPct: StatSchema,
  diskUsedPct: StatSchema,
  load1: StatSchema,
  netInKb: StatSchema,
  netOutKb: StatSchema,
});
export type MetricBucket = z.infer<typeof MetricBucketSchema>;

export const MAX_METRIC_POINTS = 600;

export const MetricsResponseSchema = z.object({
  from: IsoDateTime,
  to: IsoDateTime,
  stepSeconds: z.number().int(),
  points: z.array(MetricBucketSchema).max(MAX_METRIC_POINTS),
});
export type MetricsResponse = z.infer<typeof MetricsResponseSchema>;

export const LOGS_PAGE_MAX = 200;

export const LogsQuerySchema = z.object({
  source: z.string().min(1).max(255).optional(),
  /** This level and above. */
  level: LogLevelSchema.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  /** Case-insensitive text the line must contain. */
  q: z.string().trim().min(1).max(200).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(LOGS_PAGE_MAX).default(100),
});
export type LogsQuery = z.infer<typeof LogsQuerySchema>;

export const LogEntrySchema = LogLineSchema.extend({ id: ObjectIdString });
export const LogsResponseSchema = z.object({
  lines: z.array(LogEntrySchema),
  /** Pass as `cursor` for the next (older) page; absent on the last page. */
  nextCursor: z.string().optional(),
});
export type LogsResponse = z.infer<typeof LogsResponseSchema>;

export const LogSourcesResponseSchema = z.object({ sources: z.array(z.string()) });

// --- Incidents -----------------------------------------------------------------------------

export const IncidentsQuerySchema = z.object({
  status: IncidentStatusSchema.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type IncidentsQuery = z.infer<typeof IncidentsQuerySchema>;

export const IncidentsResponseSchema = z.object({
  incidents: z.array(IncidentSchema),
  nextCursor: z.string().optional(),
});

/** The all-servers list needs the server's name on each row. */
export const IncidentListItemSchema = IncidentSchema.extend({ serverName: z.string() });
export type IncidentListItem = z.infer<typeof IncidentListItemSchema>;
export const AllIncidentsResponseSchema = z.object({
  incidents: z.array(IncidentListItemSchema),
  nextCursor: z.string().optional(),
});
export type AllIncidentsResponse = z.infer<typeof AllIncidentsResponseSchema>;

export const IncidentDetailSchema = z.object({
  incident: IncidentSchema,
  serverName: z.string(),
  report: ReportSchema.optional(),
  evidence: EvidenceBundleSchema.optional(),
});
export type IncidentDetail = z.infer<typeof IncidentDetailSchema>;

export const REPLAY_LOG_LINES_MAX = 2000;

export const ReplayMetricSchema = z.object({
  t: IsoDateTime,
  cpu: z.number(),
  memUsedPct: z.number(),
  swapUsedPct: z.number(),
  diskUsedPct: z.number(),
  load1: z.number(),
  netInKb: z.number(),
  netOutKb: z.number(),
});

export const ReplaySchema = z.object({
  incident: IncidentSchema,
  window: z.object({ from: IsoDateTime, to: IsoDateTime }),
  /** Raw 5-second points, not averaged. */
  metrics: z.array(ReplayMetricSchema),
  processes: z.array(ProcessSnapshotSchema),
  /** Oldest first. When the window has more than 2000 lines, errors are kept before anything else. */
  logs: z.array(LogLineSchema),
  logsTruncated: z.boolean(),
});
export type Replay = z.infer<typeof ReplaySchema>;

export const FeedbackRequestSchema = FeedbackSchema;

// --- Alert channels ------------------------------------------------------------------------

export const AlertChannelTypeSchema = z.enum(["discord", "slack", "email"]);
export type AlertChannelType = z.infer<typeof AlertChannelTypeSchema>;

const DISCORD_WEBHOOK = /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d{5,25}\/[\w-]{20,100}$/;
const SLACK_WEBHOOK = /^https:\/\/hooks\.slack\.com\/services\/T[\w]+\/B[\w]+\/[\w]{10,60}$/;

/** Checks the target has the right shape for its type, so a typo is caught before the first alert. */
export function isValidChannelTarget(type: AlertChannelType, target: string): boolean {
  if (type === "discord") return DISCORD_WEBHOOK.test(target);
  if (type === "slack") return SLACK_WEBHOOK.test(target);
  return z.email().max(254).safeParse(target).success;
}

export const CreateAlertChannelRequestSchema = z
  .object({
    type: AlertChannelTypeSchema,
    name: z.string().trim().min(1).max(64),
    /** Webhook URL for discord and slack, address for email. Stored encrypted. */
    target: z.string().trim().min(3).max(500),
  })
  .superRefine((value, ctx) => {
    if (!isValidChannelTarget(value.type, value.target)) {
      ctx.addIssue({
        code: "custom",
        path: ["target"],
        message: value.type === "email" ? "must be an email address" : `must be a ${value.type} webhook URL`,
      });
    }
  });
export type CreateAlertChannelRequest = z.infer<typeof CreateAlertChannelRequestSchema>;

/** The full target is never sent back: only the last 4 characters, to tell channels apart. */
export const AlertChannelSchema = z.object({
  id: ObjectIdString,
  type: AlertChannelTypeSchema,
  name: z.string(),
  enabled: z.boolean(),
  targetHint: z.string(),
  createdAt: IsoDateTime,
});
export type AlertChannel = z.infer<typeof AlertChannelSchema>;
