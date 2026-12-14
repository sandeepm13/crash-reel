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

## Diagnosis, AI and alerts (prompt 7)

| Queue / job                     | What happens                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `evidence` / `evidence`         | Opens a crash incident, saves the evidence, publishes `incident:new`, runs the rules. Ids come from the job id, so a retry never duplicates |
| `evidence` / `threshold-report` | Queued when a threshold incident opens; runs the metric rules over the 10 minutes of metrics and error logs before the breach               |
| `explain` / `explain`           | Only when no rule matched: asks the AI (see below) and saves a report with `source: "ai"`                                                   |
| `alerts` / `alerts`             | Queued after every saved report (one job per incident): sends to the owner's enabled channels                                               |

After a report is saved the worker publishes `report:ready` and queues the alert. One report per
incident (unique index plus an id derived from the incident).

**Rules** live in `rules/*.yaml` and are checked with Zod at startup; a broken file stops the worker
with a message naming the file and the problem. See [docs/diagnosis-rules.md](../../docs/diagnosis-rules.md)
for the format and how to add one. 12 crash rules and 5 metric rules ship. Highest confidence wins,
then the rule with more conditions.

**AI explainer** (`AI_MODE`): `mock` returns a fixed fake report (default, no network). `real` calls
Claude (`AI_MODEL`, default `claude-opus-5-5`, effort set by `AI_EFFORT`) through the official SDK
with structured JSON output. Authentication: run `ant auth login` once on the machine, or set
`ANTHROPIC_API_KEY`. Notes:

- **Server-side fallbacks are on** (`fallbacks: "default"`): if the safety system declines a request on the main model, the API answers with another model instead of failing the report.
- Evidence is redacted a second time (`redactText`) and raw output trimmed before it leaves; text between `[REDACTED]` is never asked for.
- The answer is checked with Zod; one retry that tells the model what was wrong. A refusal is not retried. Confidence is capped at `medium`. Destructive-looking commands (`rm -rf /`, `mkfs`, `curl | sh`, reboot) are dropped from the steps, the text stays.
- Cost guards: `AI_DAILY_LIMIT_PER_USER` calls per user per UTC day (counted in Redis; a failed call is given back), `AI_TIMEOUT_MS` per call, SDK retries limited to 1, tokens logged on every call. At the limit the incident gets no AI report (rule reports are unaffected).

**Alerts:** channels are documents in `alertChannels` (`type`: `discord` | `slack` | `email`) whose `target`
(webhook URL or address) is stored encrypted with AES-256-GCM (`ALERTS_ENCRYPTION_KEY`) and decrypted
only when sending. One alert per incident (a Redis marker per incident and channel, so a retry only
resends to channels that failed) and at most `ALERTS_PER_HOUR_PER_USER` (10) per user per hour. Webhooks must be `https` on the real
Discord or Slack host and redirects are refused, so a stored URL can't be used to reach internal addresses.
Email needs `SMTP_HOST` (and `SMTP_USER`/`SMTP_PASS`); without it email channels report a clear failure.
Messages carry the server, what happened, the first fix and a link to `PUBLIC_URL/app/incidents/<id>`.

New metrics: `worker_reports_total{source,confidence}`, `worker_ai_calls_total{outcome}`,
`worker_alerts_total{type,outcome}`.

Try it locally (needs `npm run deps` and `npm run db:setup -w @blackbox/worker`): start the worker
with `npm run dev -w @blackbox/worker`, add an `evidence` job from a fixture such as
`packages/shared/fixtures/evidence-oom-kill.json` to the `evidence` queue, and read the `incidents`
and `reports` collections.
