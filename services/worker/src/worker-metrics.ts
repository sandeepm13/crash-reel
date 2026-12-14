import type { Queues } from "@blackbox/shared/server";
import { Counter, Gauge, Histogram, type Registry } from "prom-client";

export interface WorkerMetrics {
  jobs: Counter<"queue" | "name" | "status">;
  jobSeconds: Histogram<"queue" | "name">;
  incidentsOpened: Counter<"kind" | "rule">;
}

export function createWorkerMetrics(registry: Registry, queues: Queues): WorkerMetrics {
  new Gauge({
    name: "worker_queue_waiting",
    help: "Jobs waiting per queue (KEDA scales the worker on this)",
    labelNames: ["queue"] as const,
    registers: [registry],
    async collect() {
      for (const queue of Object.values(queues)) {
        this.set({ queue: queue.name }, await queue.getWaitingCount());
      }
    },
  });
  return {
    jobs: new Counter({
      name: "worker_jobs_total",
      help: "Jobs processed per queue, by outcome",
      labelNames: ["queue", "name", "status"] as const,
      registers: [registry],
    }),
    jobSeconds: new Histogram({
      name: "worker_job_duration_seconds",
      help: "Time spent processing one job",
      labelNames: ["queue", "name"] as const,
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [registry],
    }),
    incidentsOpened: new Counter({
      name: "worker_incidents_opened_total",
      help: "Incidents opened, by kind and rule",
      labelNames: ["kind", "rule"] as const,
      registers: [registry],
    }),
  };
}
