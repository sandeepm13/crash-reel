import { z } from "zod";
import { IsoDateTime, ObjectIdString, ServerStatus } from "./common.js";
import { LogLineSchema, MetricPointSchema } from "./batch.js";
import { IncidentSchema, ReportSchema } from "./incident.js";
import { LIVE_LOG_LINES_MAX } from "../../constants.js";

const base = { serverId: ObjectIdString };

export const LiveEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("metrics"), ...base, point: MetricPointSchema }),
  z.object({ type: z.literal("log"), ...base, lines: z.array(LogLineSchema).min(1).max(LIVE_LOG_LINES_MAX) }),
  z.object({ type: z.literal("status"), ...base, status: ServerStatus, at: IsoDateTime }),
  z.object({ type: z.literal("incident:new"), ...base, incident: IncidentSchema }),
  z.object({ type: z.literal("report:ready"), ...base, incidentId: ObjectIdString, report: ReportSchema }),
]);
export type LiveEvent = z.infer<typeof LiveEventSchema>;
export type LiveEventType = LiveEvent["type"];
