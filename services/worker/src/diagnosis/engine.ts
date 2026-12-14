import { v1 } from "@blackbox/shared";
import type { DiagnosisContext, LogEntry } from "./context.js";
import type { Condition, Operator, Rule } from "./rule-schema.js";

export interface RuleMatch {
  rule: Rule;
  evidenceLines: v1.EvidenceLine[];
  vars: Record<string, string>;
}

interface ConditionResult {
  matched: boolean;
  evidence: v1.EvidenceLine[];
  vars: Record<string, string>;
}

const MISS: ConditionResult = { matched: false, evidence: [], vars: {} };
const hit = (evidence: v1.EvidenceLine[] = [], vars: Record<string, string> = {}): ConditionResult => ({
  matched: true,
  evidence,
  vars,
});

const MAX_LINES_PER_PATTERN = 3;
const CONFIDENCE_RANK: Record<v1.Confidence, number> = { high: 3, medium: 2, low: 1 };

export function compare(left: v1.FactValue, op: Operator, right: v1.FactValue): boolean {
  if (typeof left === "number" && typeof right === "number") {
    switch (op) {
      case ">=":
        return left >= right;
      case "<=":
        return left <= right;
      case ">":
        return left > right;
      case "<":
        return left < right;
      case "==":
        return left === right;
      case "!=":
        return left !== right;
    }
  }
  // Strings and booleans only support equality; ordering a string makes no sense here.
  if (op === "==") return left === right;
  if (op === "!=") return left !== right;
  return false;
}

function factValue(ctx: DiagnosisContext, path: string): v1.FactValue | undefined {
  const [checkId, key] = path.split(".") as [v1.CheckId, string];
  return ctx.checks.get(checkId)?.facts[key];
}

function logLines(ctx: DiagnosisContext, scopes: string[]): LogEntry[] {
  return scopes.flatMap((scope) => {
    if (scope === "window_logs") return ctx.windowLogs;
    const check = ctx.checks.get(scope as v1.CheckId);
    return check
      ? check.raw.split("\n").map((text) => ({ source: check.id as v1.EvidenceSource, text }))
      : [];
  });
}

function series(ctx: DiagnosisContext, metric: keyof DiagnosisContext["series"]) {
  return ctx.series[metric] ?? [];
}

/** Least-squares slope in points per minute. */
export function slopePerMinute(points: Array<{ t: number; value: number }>): number {
  if (points.length < 2) return 0;
  const n = points.length;
  const t0 = points[0]!.t;
  const xs = points.map((p) => (p.t - t0) / 60_000);
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = points.reduce((a, p) => a + p.value, 0) / n;
  let num = 0;
  let den = 0;
  points.forEach((p, i) => {
    num += (xs[i]! - meanX) * (p.value - meanY);
    den += (xs[i]! - meanX) ** 2;
  });
  return den === 0 ? 0 : num / den;
}

function evaluate(condition: Condition, ctx: DiagnosisContext): ConditionResult {
  if ("fact" in condition) {
    const value = factValue(ctx, condition.fact);
    if (value === undefined || !compare(value, condition.op, condition.value)) return MISS;
    const checkId = condition.fact.split(".")[0] as v1.CheckId;
    return hit([{ source: checkId, text: `${condition.fact.split(".")[1]} = ${String(value)}` }]);
  }
  if ("log_contains" in condition) {
    const scopes = condition.in ?? (ctx.kind === "crash" ? ["kernel_log", "service_logs"] : ["window_logs"]);
    const pattern = new RegExp(condition.log_contains, condition.ignore_case ? "i" : "");
    const evidence: v1.EvidenceLine[] = [];
    let vars: Record<string, string> = {};
    for (const line of logLines(ctx, scopes)) {
      const match = pattern.exec(line.text);
      if (!match) continue;
      if (evidence.length === 0) vars = { ...(match.groups ?? {}) };
      evidence.push({
        source: line.source,
        text: line.text.slice(0, 2000),
        ...(line.t ? { t: line.t } : {}),
      });
      if (evidence.length >= MAX_LINES_PER_PATTERN) break;
    }
    return evidence.length > 0 ? hit(evidence, vars) : MISS;
  }
  if ("crash_kind_is" in condition) {
    const kinds = Array.isArray(condition.crash_kind_is)
      ? condition.crash_kind_is
      : [condition.crash_kind_is];
    return ctx.crash && kinds.includes(ctx.crash.kind) ? hit() : MISS;
  }
  if ("check_failed" in condition) {
    const check = ctx.checks.get(condition.check_failed);
    return check && !check.ok ? hit(check.error ? [{ source: check.id, text: check.error }] : []) : MISS;
  }
  if ("incident_rule_is" in condition) {
    return ctx.incidentRule === condition.incident_rule_is ? hit() : MISS;
  }
  if ("metric_rising" in condition) {
    const points = series(ctx, condition.metric_rising);
    const slope = slopePerMinute(points);
    if (points.length < 6 || slope < condition.min_per_minute) return MISS;
    const first = points[0]!.value;
    const last = points.at(-1)!.value;
    const minutes = Math.round((points.at(-1)!.t - points[0]!.t) / 60_000);
    return hit([
      {
        source: "metrics",
        text: `${condition.metric_rising} rose from ${first.toFixed(0)}% to ${last.toFixed(0)}% over ${minutes} min (+${slope.toFixed(1)} per minute)`,
      },
    ]);
  }
  const points = series(ctx, condition.metric).map((p) => p.value);
  if (points.length === 0) return MISS;
  const stat = {
    max: Math.max(...points),
    min: Math.min(...points),
    avg: points.reduce((a, b) => a + b, 0) / points.length,
    last: points.at(-1)!,
  }[condition.stat];
  return compare(stat, condition.op, condition.value)
    ? hit([{ source: "metrics", text: `${condition.metric} ${condition.stat} = ${stat.toFixed(1)}` }])
    : MISS;
}

/** Every condition must hold. Returns the evidence and named regex groups that made it match. */
export function matchRule(rule: Rule, ctx: DiagnosisContext): RuleMatch | null {
  if (rule.appliesTo !== ctx.kind) return null;
  const evidence: v1.EvidenceLine[] = [];
  let vars: Record<string, string> = {};
  for (const condition of rule.when) {
    const result = evaluate(condition, ctx);
    if (!result.matched) return null;
    evidence.push(...result.evidence);
    vars = { ...vars, ...result.vars };
  }
  return { rule, evidenceLines: dedupe(evidence).slice(0, 30), vars };
}

function dedupe(lines: v1.EvidenceLine[]): v1.EvidenceLine[] {
  const seen = new Set<string>();
  return lines.filter((l) => {
    const key = `${l.source}|${l.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Highest confidence wins; among equals, the rule with more conditions (more specific) wins. */
export function bestMatch(rules: Rule[], ctx: DiagnosisContext): RuleMatch | null {
  const matches = rules.map((r) => matchRule(r, ctx)).filter((m): m is RuleMatch => m !== null);
  matches.sort(
    (a, b) =>
      CONFIDENCE_RANK[b.rule.confidence] - CONFIDENCE_RANK[a.rule.confidence] ||
      b.rule.when.length - a.rule.when.length,
  );
  return matches[0] ?? null;
}

// --- Placeholders -------------------------------------------------------------------------

/** Values that may appear inside a copyable command: no spaces, quotes or shell syntax. */
const SHELL_SAFE = /^[\w.@:/+=,-]{1,200}$/;

function placeholderValues(ctx: DiagnosisContext, vars: Record<string, string>): Record<string, string> {
  const fact = (path: string) => {
    const value = factValue(ctx, path);
    return value === undefined ? undefined : String(value);
  };
  const values: Record<string, string | undefined> = {
    target: ctx.crash?.target ?? "the server",
    crash_kind: ctx.crash?.kind,
    exit_code: ctx.crash?.exitCode !== undefined ? String(ctx.crash.exitCode) : fact("what_died.exitCode"),
    signal: ctx.crash?.signal ?? fact("what_died.signal"),
    process: fact("kernel_log.oomVictim") ?? fact("what_died.process"),
    biggest_folder: fact("disk.biggestFolder"),
    port: fact("ports.usualPort"),
    port_process: fact("ports.usualPortProcess"),
    nginx_error: fact("config_check.nginxError"),
    domain: fact("certificates.soonestDomain"),
    packages: fact("recent_changes.packages"),
    source: ctx.trigger?.source,
    value: ctx.trigger ? String(Math.round(ctx.trigger.value)) : undefined,
    ...vars,
  };
  return Object.fromEntries(Object.entries(values).filter((e): e is [string, string] => e[1] !== undefined));
}

function fill(
  template: string,
  ctx: DiagnosisContext,
  values: Record<string, string>,
  forCommand: boolean,
): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name: string) => {
    const value = values[name] ?? (name.includes(".") ? factValue(ctx, name)?.toString() : undefined);
    if (value === undefined) return `<${name}>`;
    // Evidence comes from the user's server; never let it become shell syntax in a command.
    if (forCommand && !SHELL_SAFE.test(value)) return `<${name}>`;
    return value.replace(/\s+/g, " ").slice(0, 300);
  });
}

export function renderReport(match: RuleMatch, ctx: DiagnosisContext): v1.ReportContent {
  const values = placeholderValues(ctx, match.vars);
  const text = (t: string) => fill(t, ctx, values, false);
  return v1.ReportContentSchema.parse({
    whatHappened: text(match.rule.whatHappened),
    why: match.rule.why.map(text),
    evidenceLines: match.evidenceLines,
    fixNow: match.rule.fixNow.map((step) => ({
      text: text(step.text),
      ...(step.command ? { command: fill(step.command, ctx, values, true) } : {}),
    })),
    prevent: text(match.rule.prevent),
  });
}
