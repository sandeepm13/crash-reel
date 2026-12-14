import { z } from "zod";
import * as v1 from "./v1/index.js";

/** The contracts the Python agent produces or consumes, keyed by output file name. */
export const AGENT_SCHEMAS = {
  "enroll-request": v1.EnrollRequestSchema,
  "enroll-response": v1.EnrollResponseSchema,
  discovery: v1.DiscoverySchema,
  batch: v1.BatchSchema,
  "evidence-bundle": v1.EvidenceBundleSchema,
} as const;

/** JSON Schema (draft 2020-12) text for one schema, stable across runs so diffs stay meaningful. */
export function toJsonSchemaText(name: string, schema: z.ZodType): string {
  // "input" describes what a sender must produce, which is what the agent validates against.
  const json = z.toJSONSchema(schema, { target: "draft-2020-12", io: "input" });
  return `${JSON.stringify({ $id: `blackbox/v1/${name}.schema.json`, ...json }, null, 2)}\n`;
}
