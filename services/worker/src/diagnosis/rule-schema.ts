import { v1 } from "@blackbox/shared";
import { z } from "zod";

export const OperatorSchema = z.enum([">=", "<=", ">", "<", "==", "!="]);
export type Operator = z.infer<typeof OperatorSchema>;

/** Series a threshold rule can look at. */
export const MetricNameSchema = z.enum(["memUsedPct", "cpu", "diskUsedPct", "swapUsedPct", "load1"]);
export type MetricName = z.infer<typeof MetricNameSchema>;

/** Where log_contains searches: the raw output of a check, or the incident window's logs. */
export const LogScopeSchema = z.union([v1.CheckIdSchema, z.literal("window_logs")]);
export type LogScope = z.infer<typeof LogScopeSchema>;

const FACT_PATH = /^([a-z_]+)\.([A-Za-z0-9_]+)$/;

export const FactConditionSchema = z.strictObject({
  fact: z
    .string()
    .regex(FACT_PATH, "must look like <check>.<fact>, e.g. disk.maxUsedPct")
    .refine((path) => v1.CHECK_IDS.includes(path.split(".")[0] as v1.CheckId), {
      message: `the part before the dot must be a check id (${v1.CHECK_IDS.join(", ")})`,
    }),
  op: OperatorSchema,
  value: z.union([z.number(), z.string(), z.boolean()]),
});

export const LogConditionSchema = z.strictObject({
  log_contains: z.string().min(1).refine(isValidRegex, { message: "is not a valid regular expression" }),
  in: z.array(LogScopeSchema).min(1).optional(),
  ignore_case: z.boolean().optional(),
});

export const CrashKindConditionSchema = z.strictObject({
  crash_kind_is: z.union([v1.CrashKindSchema, z.array(v1.CrashKindSchema).min(1)]),
});

export const CheckFailedConditionSchema = z.strictObject({ check_failed: v1.CheckIdSchema });

export const IncidentRuleConditionSchema = z.strictObject({
  incident_rule_is: z.enum(["memory_high", "disk_full", "error_storm", "cpu_high"]),
});

export const MetricStatConditionSchema = z.strictObject({
  metric: MetricNameSchema,
  stat: z.enum(["max", "min", "avg", "last"]),
  op: OperatorSchema,
  value: z.number(),
});

/** The series rose by at least this many points per minute across the window (least squares). */
export const MetricRisingConditionSchema = z.strictObject({
  metric_rising: MetricNameSchema,
  min_per_minute: z.number().positive(),
});

export const ConditionSchema = z.union([
  FactConditionSchema,
  LogConditionSchema,
  CrashKindConditionSchema,
  CheckFailedConditionSchema,
  IncidentRuleConditionSchema,
  MetricStatConditionSchema,
  MetricRisingConditionSchema,
]);
export type Condition = z.infer<typeof ConditionSchema>;

/** Names every rule may use in {{placeholders}}, besides <check>.<fact> and regex group names. */
export const BUILT_IN_PLACEHOLDERS = [
  "target",
  "crash_kind",
  "exit_code",
  "signal",
  "process",
  "biggest_folder",
  "port",
  "port_process",
  "nginx_error",
  "domain",
  "packages",
  "source",
  "value",
] as const;

export const RuleSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9_]+$/, "use lowercase letters, digits and _"),
    title: z.string().min(1).max(200),
    appliesTo: z.enum(["crash", "threshold"]),
    confidence: v1.ConfidenceSchema,
    when: z.array(ConditionSchema).min(1),
    whatHappened: z.string().min(1).max(600),
    why: z.array(z.string().min(1).max(1000)).min(1).max(10),
    fixNow: z
      .array(z.strictObject({ text: z.string().min(1).max(500), command: z.string().max(1000).optional() }))
      .min(1)
      .max(10),
    prevent: z.string().min(1).max(2000),
  })
  .superRefine((rule, ctx) => {
    const known = new Set<string>([...BUILT_IN_PLACEHOLDERS, ...regexGroupNames(rule.when)]);
    for (const name of placeholdersIn(rule)) {
      if (!known.has(name) && !FACT_PATH.test(name)) {
        ctx.addIssue({ code: "custom", path: ["when"], message: `unknown placeholder {{${name}}}` });
      }
    }
  });
export type Rule = z.infer<typeof RuleSchema>;

function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g;

export function placeholdersIn(rule: Pick<Rule, "whatHappened" | "why" | "fixNow" | "prevent">): string[] {
  const texts = [
    rule.whatHappened,
    ...rule.why,
    rule.prevent,
    ...rule.fixNow.flatMap((s) => [s.text, s.command ?? ""]),
  ];
  return texts.flatMap((t) => [...t.matchAll(PLACEHOLDER)].map((m) => m[1]!));
}

export function regexGroupNames(conditions: Condition[]): string[] {
  return conditions.flatMap((c) =>
    "log_contains" in c ? [...c.log_contains.matchAll(/\(\?<([A-Za-z_]\w*)>/g)].map((m) => m[1]!) : [],
  );
}
