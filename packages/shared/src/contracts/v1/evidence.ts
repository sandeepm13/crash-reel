import { z } from "zod";
import { IsoDateTime, ObjectIdString, maxBytes } from "./common.js";
import { EVIDENCE_RAW_MAX_BYTES } from "../../constants.js";

export const CrashKindSchema = z.enum(["service_failed", "container_exit", "oom_kill", "manual"]);
export type CrashKind = z.infer<typeof CrashKindSchema>;

/** The fixed investigation checklist. Adding a check means changing the contract on purpose. */
export const CheckIdSchema = z.enum([
  "what_died",
  "kernel_log",
  "memory",
  "disk",
  "inodes",
  "cpu_load",
  "service_logs",
  "recent_changes",
  "config_check",
  "ports",
  "network",
  "certificates",
  "auth_log",
  "clock",
]);
export type CheckId = z.infer<typeof CheckIdSchema>;
export const CHECK_IDS: readonly CheckId[] = CheckIdSchema.options;

export const FactValueSchema = z.union([z.string().max(2000), z.number(), z.boolean()]);
export type FactValue = z.infer<typeof FactValueSchema>;

/**
 * One investigation check. ok is false when the check found a problem (a full disk, an expired
 * certificate, OOM kills in the kernel log) or could not run, in which case error says why.
 * Descriptive checks such as what_died and recent_changes are ok unless they fail to run.
 */
export const CheckResultSchema = z.object({
  id: CheckIdSchema,
  ok: z.boolean(),
  durationMs: z.number().int().min(0),
  facts: z.record(z.string().max(100), FactValueSchema),
  raw: maxBytes(EVIDENCE_RAW_MAX_BYTES),
  error: z.string().max(1000).optional(),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const CrashSchema = z.object({
  kind: CrashKindSchema,
  target: z.string().min(1).max(255),
  exitCode: z.number().int().optional(),
  signal: z.string().max(20).optional(),
  at: IsoDateTime,
});
export type Crash = z.infer<typeof CrashSchema>;

export const EvidenceBundleSchema = z.object({
  serverId: ObjectIdString,
  crash: CrashSchema,
  checks: z
    .array(CheckResultSchema)
    .max(CHECK_IDS.length)
    .refine((checks) => new Set(checks.map((c) => c.id)).size === checks.length, {
      message: "each check id may appear only once",
    }),
  collectedAt: IsoDateTime,
});
export type EvidenceBundle = z.infer<typeof EvidenceBundleSchema>;
