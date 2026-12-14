import { z } from "zod";

const isoUtc = z.string().datetime();

export const enrollRequestSchema = z.object({
  enrollmentToken: z.string().min(16).max(256),
  hostname: z.string().min(1).max(255),
  os: z.string().max(255),
  agentVersion: z.string().max(32),
});

export const metricSampleSchema = z.object({
  ts: isoUtc,
  cpuPercent: z.number().min(0).max(100),
  memUsedPercent: z.number().min(0).max(100),
  diskUsedPercent: z.number().min(0).max(100),
  netRxBytesPerSec: z.number().min(0),
  netTxBytesPerSec: z.number().min(0),
  topProcesses: z
    .array(
      z.object({
        pid: z.number().int(),
        name: z.string().max(255),
        cpuPercent: z.number().min(0),
        memBytes: z.number().min(0),
      }),
    )
    .max(10),
});

export const metricsBatchSchema = z.object({
  samples: z.array(metricSampleSchema).min(1).max(500),
});

export const evidenceBundleSchema = z.object({
  detectedAt: isoUtc,
  trigger: z.string().max(255),
  service: z.string().max(255).optional(),
  // Each checklist item (kernel log, memory, disk, ...) is one named, size-limited text result.
  checks: z
    .array(z.object({ name: z.string().max(100), ok: z.boolean(), output: z.string().max(20_000) }))
    .max(50),
});

export type EnrollRequest = z.infer<typeof enrollRequestSchema>;
export type MetricSample = z.infer<typeof metricSampleSchema>;
export type MetricsBatch = z.infer<typeof metricsBatchSchema>;
export type EvidenceBundle = z.infer<typeof evidenceBundleSchema>;
