import { Counter, type Registry } from "prom-client";

export interface IngestMetrics {
  enqueueFailures: Counter<"queue">;
  authFailures: Counter<"reason">;
  enrollments: Counter<"result">;
}

export function createIngestMetrics(registry: Registry): IngestMetrics {
  return {
    enqueueFailures: new Counter({
      name: "ingest_enqueue_failures_total",
      help: "Payloads that could not be put on a queue",
      labelNames: ["queue"] as const,
      registers: [registry],
    }),
    authFailures: new Counter({
      name: "ingest_auth_failures_total",
      help: "Rejected API keys by reason",
      labelNames: ["reason"] as const,
      registers: [registry],
    }),
    enrollments: new Counter({
      name: "ingest_enrollments_total",
      help: "Enrollment attempts by result",
      labelNames: ["result"] as const,
      registers: [registry],
    }),
  };
}
