import type { v1 } from "@blackbox/shared";
import type { MetricName } from "./rule-schema.js";

export interface LogEntry {
  source: v1.EvidenceSource;
  text: string;
  t?: string;
}

/** Everything a rule can look at, for a crash (evidence) or a threshold incident (metrics, logs). */
export interface DiagnosisContext {
  kind: "crash" | "threshold";
  crash?: v1.Crash;
  checks: Map<v1.CheckId, v1.CheckResult>;
  /** Threshold incidents: error lines from the incident window. */
  windowLogs: LogEntry[];
  incidentRule?: string;
  trigger?: { value: number; source?: string };
  series: Partial<Record<MetricName, Array<{ t: number; value: number }>>>;
}

export function crashContext(bundle: Pick<v1.EvidenceBundle, "crash" | "checks">): DiagnosisContext {
  return {
    kind: "crash",
    crash: bundle.crash,
    checks: new Map(bundle.checks.map((c) => [c.id, c])),
    windowLogs: [],
    series: {},
  };
}
