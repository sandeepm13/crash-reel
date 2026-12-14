import { z } from "zod";
import { IsoDateTime, ObjectIdString, Percent } from "./common.js";
import { BATCH_LIMITS } from "../../constants.js";

export const MetricPointSchema = z.object({
  t: IsoDateTime,
  cpu: Percent,
  memUsedPct: Percent,
  swapUsedPct: Percent,
  diskUsedPct: Percent,
  load1: z.number().min(0),
  netInKb: z.number().min(0),
  netOutKb: z.number().min(0),
});
export type MetricPoint = z.infer<typeof MetricPointSchema>;

export const TopProcessSchema = z.object({
  name: z.string().min(1).max(255),
  pid: z.number().int().min(0),
  cpu: z.number().min(0),
  memMb: z.number().min(0),
});
export type TopProcess = z.infer<typeof TopProcessSchema>;

export const ProcessSnapshotSchema = z.object({
  t: IsoDateTime,
  top: z.array(TopProcessSchema).max(BATCH_LIMITS.topProcesses),
});
export type ProcessSnapshot = z.infer<typeof ProcessSnapshotSchema>;

export const LogLevelSchema = z.enum(["debug", "info", "warn", "error", "fatal"]);
export type LogLevel = z.infer<typeof LogLevelSchema>;
/** Ordered low to high, for "this level and above" filters. */
export const LOG_LEVELS: readonly LogLevel[] = LogLevelSchema.options;

export const LogLineSchema = z.object({
  t: IsoDateTime,
  source: z.string().min(1).max(255),
  level: LogLevelSchema,
  line: z.string().max(BATCH_LIMITS.logLineChars),
});
export type LogLine = z.infer<typeof LogLineSchema>;

export const BatchSchema = z.object({
  serverId: ObjectIdString,
  sentAt: IsoDateTime,
  metrics: z.array(MetricPointSchema).max(BATCH_LIMITS.metricPoints),
  processes: z.array(ProcessSnapshotSchema).max(BATCH_LIMITS.metricPoints),
  logs: z.array(LogLineSchema).max(BATCH_LIMITS.logLines),
});
export type Batch = z.infer<typeof BatchSchema>;
