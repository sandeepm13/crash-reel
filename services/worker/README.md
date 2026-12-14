# services/worker

Consumes the queues, stores data, detects threshold incidents and publishes live events.
HTTP on port 9464 serves only `/healthz`, `/readyz`, `/version` and `/metrics`.

Setup once (and after pulling schema changes): `npm run db:setup -w @blackbox/worker`. It creates
the `metrics` and `processes` time-series collections (7-day expiry), the `logs` collection
(TTL, `{serverId, source, t}` and text indexes) and every other index. Safe to run again.

## Jobs (prompt 6)

| Queue / job                 | What happens                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `batches` / `batch`         | `insertMany` (unordered) metrics, processes, logs; server `online` + `lastSeenAt`; live `metrics` and `log` events; threshold rules |
| `batches` / `discovery`     | Latest inventory saved on the server (older reports arriving late are ignored)                                                      |
| `batches` / `offline-check` | Repeatable every 30 s: servers silent for 60 s go `offline` (live `status` event)                                                   |

**Idempotent retries:** log lines get deterministic ids (hash of job id + line index) and a
`processedJobs` marker (1-day TTL) records finished jobs. Time-series collections can't enforce
unique ids, so a crash exactly between the metric insert and the marker can repeat one point;
bucketed charts absorb that. Follow-up work (presence, live events, thresholds) runs after the
marker and is best effort, so a retry never double-counts errors.

**Threshold incidents** (rolling windows in Redis, judged at the batch's data time):
memory > 90% for 60 s, disk > 95% (critical), > 50 error lines in 60 s from one source, CPU > 95%
for 5 min. One open incident per server and rule, enforced by a partial unique index; it resolves
after 10 minutes without a breach. The incident window is the 10 minutes before it opened.

**Retries:** 5 attempts with exponential backoff (set when ingest enqueues). Failed jobs are kept
in Redis; the last failure is logged at error level with the job id.

**Metrics:** `worker_jobs_total{queue,name,status}`, `worker_job_duration_seconds`,
`worker_queue_waiting{queue}` (for KEDA), `worker_incidents_opened_total{kind,rule}`.
