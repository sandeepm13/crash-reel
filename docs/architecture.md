# Architecture

The system design every service follows. Keep this file in step with the code.

## From a crash to a report

1. A process on the user's server dies. The agent sees it in the journal: a failed systemd unit, a container exit, or a kernel out-of-memory kill.
2. Within seconds, the agent runs the investigation checklist (memory, disk, kernel log, the service's last logs, recent changes, config checks, ports, certificates, clock) and builds an **evidence bundle**.
3. The agent sends the bundle to ingest at `POST /v1/evidence`. ingest checks the API key and puts it on the `evidence` queue.
4. worker creates an **incident**, saves the evidence, and runs the **diagnosis rules**. If a rule matches, it writes the report. If none match, it puts an `explain` job on the queue for the AI.
5. worker publishes `incident:new` and later `report:ready` on Redis. api forwards them to the user's browser over Socket.IO, and the `alerts` queue sends a Discord, Slack or email message.
6. The user opens the report: what happened, why (with evidence), how to fix it now, how to prevent it, and the replay.

## Data model (MongoDB)

| Collection      | Main fields                                                                                                                                                                                      | Notes                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users`         | `email`, `passwordHash`, `createdAt`                                                                                                                                                             | Passwords hashed with bcrypt                                                                                                                                             |
| `servers`       | `userId`, `name`, `status` (pending, online, offline), `keyHash`, `enrollTokenHash`, `enrollExpiresAt`, `discovered` (services, containers, ports, software), `os`, `agentVersion`, `lastSeenAt` | `keyHash` is SHA-256 of the API key; the key itself is never stored                                                                                                      |
| `metrics`       | `t`, `meta.serverId`, `cpu`, `memUsedPct`, `swapUsedPct`, `diskUsedPct`, `load1`, `netInKb`, `netOutKb`                                                                                          | Time-series collection; deleted after 7 days                                                                                                                             |
| `processes`     | `t`, `meta.serverId`, `top` (name, pid, cpu, memMb)                                                                                                                                              | Time-series; top 10 processes every 5 seconds; 7 days                                                                                                                    |
| `logs`          | `t`, `serverId`, `source`, `level`, `line`                                                                                                                                                       | A normal collection, because time-series collections can't have a text index. TTL index on `t` (7 days), compound index on `serverId + source + t`, text index on `line` |
| `incidents`     | `serverId`, `kind` (crash, threshold), `title`, `severity`, `status` (open, resolved), `startedAt`, `window` (from, to), `evidenceId`, `reportId`                                                | One per crash or threshold breach                                                                                                                                        |
| `evidence`      | `incidentId`, `collectedAt`, `checks` (id, ok, facts, raw output trimmed to 4 KB)                                                                                                                | Secrets removed by the agent before sending                                                                                                                              |
| `reports`       | `incidentId`, `source` (rule or ai), `ruleId`, `confidence`, `whatHappened`, `why`, `evidenceLines`, `fixNow` (text + command), `prevent`, `feedback`                                            | What the user reads                                                                                                                                                      |
| `alertChannels` | `userId`, `type` (discord, slack, email), `target` (encrypted), `enabled`                                                                                                                        | Webhook URLs encrypted at rest                                                                                                                                           |

## Agent endpoints (ingest, `ingest.yourdomain.com`)

| Method and path      | Body                                                           | Answer                                                     |
| -------------------- | -------------------------------------------------------------- | ---------------------------------------------------------- |
| `POST /v1/enroll`    | One-time enrollment token, hostname, OS                        | `serverId` and the permanent API key (sent only this once) |
| `POST /v1/discovery` | Services, containers, ports, software found                    | `202`                                                      |
| `POST /v1/ingest`    | A batch of metrics, top processes and log lines (gzip allowed) | `202`                                                      |
| `POST /v1/evidence`  | An evidence bundle after a crash                               | `202`                                                      |

## Dashboard endpoints (api, `yourdomain.com/api`)

| Area      | Endpoints                                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Auth      | `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`                                                                                       |
| Servers   | `GET /servers`, `POST /servers` (returns the install command), `GET /servers/:id`, `DELETE /servers/:id`, `POST /servers/:id/rotate-key`                           |
| Data      | `GET /servers/:id/metrics?from&to&step`, `GET /servers/:id/logs?source&level&from&to&q&cursor`                                                                     |
| Incidents | `GET /servers/:id/incidents`, `GET /incidents/:id` (report + evidence), `GET /incidents/:id/replay`, `POST /incidents/:id/resolve`, `POST /incidents/:id/feedback` |
| Alerts    | `GET /alert-channels`, `POST /alert-channels`, `DELETE /alert-channels/:id`, `POST /alert-channels/:id/test`                                                       |

## Queues and live events

| Name               | Type                  | Producer → consumer | Carries                                                    |
| ------------------ | --------------------- | ------------------- | ---------------------------------------------------------- |
| `batches`          | BullMQ queue          | ingest → worker     | Metric, process and log batches                            |
| `evidence`         | BullMQ queue          | ingest → worker     | Evidence bundles                                           |
| `explain`          | BullMQ queue          | worker → worker     | Incidents that need the AI                                 |
| `alerts`           | BullMQ queue          | worker → worker     | Messages to send to alert channels                         |
| `live:server:<id>` | Redis pub/sub channel | worker → api        | `metrics`, `log`, `status`, `incident:new`, `report:ready` |
| `server:<id>`      | Socket.IO room        | api → browser       | The same events, only to that server's owner               |

## Contracts (`packages/shared`)

All messages between services are Zod schemas under the `v1` namespace
(`import { v1 } from "@blackbox/shared"`): `EnrollRequest/Response`, `Discovery`, `Batch`
(`MetricPoint`, `ProcessSnapshot`, `LogLine`), `EvidenceBundle` (`Crash`, `CheckResult`, the 14
`CheckId`s), `Incident`, `Report` (`ReportContent`, `EvidenceLine`, `FixStep`), `Feedback`,
`LiveEvent` and `ErrorBody`/`ErrorCode`. Limits, queue names and channel helpers are in
`constants.ts`. Example payloads live in `packages/shared/fixtures/`.

- `Discovery` carries `serverId` and `sentAt`, like `Batch`, so ingest can check ownership and
  build an idempotent job id.
- `EvidenceLine` is `{source, text, t?}`; `source` is a check id, or `metrics` for threshold
  incidents, so the report can label each line.
- Discovery jobs share the `batches` queue with metric batches, under the job name `discovery`.
- The Python agent validates against JSON Schema copies in `agent/schemas/`, generated with
  `npm run schemas:export`; `npm run lint` fails if they are stale.

## Storage notes

- `logs` documents also carry `sev` (debug 0 .. fatal 4), so "this level and above" is one indexed `$gte`.
- Threshold incidents carry `rule` (`memory_high`, `disk_full`, `error_storm`, `cpu_high`), `lastBreachAt` and `trigger`; a partial unique index allows one open incident per server and rule.
- `processedJobs` (1-day TTL) records finished batch jobs for idempotent retries.
- Live log events carry at most 50 lines per batch: errors first, then the newest.

## Local demo and tests

- `npm run seed` fills a local database with a demo user (`demo@blackbox.local`), two servers with 24 hours of metrics and logs, and three incidents with reports (two from rules, one AI-style). It is safe to run again and refuses to run when `NODE_ENV=production`.
- `make e2e` starts api, ingest, worker and web against a throwaway database, then runs a Playwright test in which a fake agent enrolls, streams for 60 seconds and sends an OOM crash; the test checks the live charts, the incident, the rule report, feedback and the replay.
- `demo/crashlab` plus `scripts/demo.sh <scenario>` reproduce real failures on a VM (see its README).
- Decisions are recorded in [adr/](adr/).
