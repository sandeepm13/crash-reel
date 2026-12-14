import { z } from "zod";
import { IsoDateTime, ObjectIdString } from "./common.js";
import { CheckIdSchema } from "./evidence.js";

export const IncidentKindSchema = z.enum(["crash", "threshold"]);
export const IncidentStatusSchema = z.enum(["open", "resolved"]);
export const SeveritySchema = z.enum(["info", "warning", "critical"]);
export type Severity = z.infer<typeof SeveritySchema>;

export const IncidentSchema = z.object({
  id: ObjectIdString,
  serverId: ObjectIdString,
  kind: IncidentKindSchema,
  title: z.string().min(1).max(200),
  severity: SeveritySchema,
  status: IncidentStatusSchema,
  startedAt: IsoDateTime,
  resolvedAt: IsoDateTime.optional(),
  window: z.object({ from: IsoDateTime, to: IsoDateTime }),
  evidenceId: ObjectIdString.optional(),
  reportId: ObjectIdString.optional(),
  /** For threshold incidents: the metric rule that opened it (memory_high, disk_full, ...). */
  rule: z.string().max(100).optional(),
});
export type Incident = z.infer<typeof IncidentSchema>;

export const ConfidenceSchema = z.enum(["high", "medium", "low"]);
export type Confidence = z.infer<typeof ConfidenceSchema>;

/** Where an evidence line came from: an investigation check, or for threshold incidents the metrics or logs in the window. */
export const EvidenceSourceSchema = z.union([CheckIdSchema, z.literal("metrics"), z.literal("logs")]);
export type EvidenceSource = z.infer<typeof EvidenceSourceSchema>;

export const EvidenceLineSchema = z.object({
  source: EvidenceSourceSchema,
  text: z.string().min(1).max(2000),
  t: IsoDateTime.optional(),
});
export type EvidenceLine = z.infer<typeof EvidenceLineSchema>;

export const FixStepSchema = z.object({
  text: z.string().min(1).max(500),
  command: z.string().max(1000).optional(),
});
export type FixStep = z.infer<typeof FixStepSchema>;

/** The part of a report a rule or the AI writes. Also the shape the AI must answer in. */
export const ReportContentSchema = z.object({
  whatHappened: z.string().min(1).max(600),
  why: z.array(z.string().min(1).max(1000)).min(1).max(10),
  evidenceLines: z.array(EvidenceLineSchema).max(30),
  fixNow: z.array(FixStepSchema).min(1).max(10),
  prevent: z.string().min(1).max(2000),
});
export type ReportContent = z.infer<typeof ReportContentSchema>;

export const FeedbackSchema = z.object({
  helpful: z.boolean(),
  comment: z.string().max(2000).optional(),
});
export type Feedback = z.infer<typeof FeedbackSchema>;

export const ReportSchema = ReportContentSchema.extend({
  id: ObjectIdString,
  incidentId: ObjectIdString,
  source: z.enum(["rule", "ai"]),
  ruleId: z.string().max(100).optional(),
  confidence: ConfidenceSchema,
  createdAt: IsoDateTime,
  feedback: FeedbackSchema.extend({ at: IsoDateTime }).optional(),
}).refine((r) => r.source !== "rule" || r.ruleId !== undefined, {
  message: "rule reports need a ruleId",
  path: ["ruleId"],
});
export type Report = z.infer<typeof ReportSchema>;
