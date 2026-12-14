# Blackbox: development prompts

Dec 12, 2026 · @Sandeep

Thirteen prompts that build the whole Blackbox app, in order, ready to paste into Claude Code. They cover development only. Docker, servers and deployment follow in the DevOps plan.

## How to use these prompts

Run the prompts one at a time, in order. Each one builds on the last. Don't paste them all at once: a coding agent does its best work on one focused task with clear "done when" checks.

### The loop for every prompt

1. **Make a branch** from `develop`, for example `git checkout -b feat/p05-ingest`.
2. **Start a fresh Claude Code session** in the repo, so the earlier work doesn't confuse it. It reads `CLAUDE.md` (Prompt 0) by itself.
3. **Paste the prompt.** Each prompt asks for a plan first. Read the plan, push back on anything you don't understand, then say "go".
4. **Review the code yourself.** Ask "why" about anything you can't explain. You'll have to explain this code in interviews.
5. **Run the checks:** `make lint test` plus the prompt's own "done when" list.
6. **Commit and open a PR into `develop`.** Merge only when everything passes.

### Rules

- **Never skip the plan step.** A wrong plan caught early saves an hour of wrong code.
- **If the agent invents a requirement,** stop it and point to `CLAUDE.md`. If the design truly needs to change, update `CLAUDE.md` first, then continue.
- **Keep `CLAUDE.md` current.** When a decision changes, write it there, so every new session starts with the truth.
- **Prompts 9 to 11 (the UI) take the longest.** Give them more time, and share screenshots back with the agent when something doesn't look right.
- **Placeholders:** replace `<your-github>` with your GitHub username. The product's public name isn't chosen yet, so the code uses the codename `blackbox` and reads the display name from an `APP_NAME` setting.

## System design reference

This is the design every prompt follows. Prompt 0 puts the same decisions into `CLAUDE.md`.

### From a crash to a report

1. A process on the user's server dies. The agent sees it in the journal: a failed systemd unit, a container exit, or a kernel out-of-memory kill.
2. Within seconds, the agent runs the investigation checklist (memory, disk, kernel log, the service's last logs, recent changes, config checks, ports, certificates, clock) and builds an **evidence bundle**.
3. The agent sends the bundle to ingest at `POST /v1/evidence`. ingest checks the API key and puts it on the `evidence` queue.
4. worker creates an **incident**, saves the evidence, and runs the **diagnosis rules**. If a rule matches, it writes the report. If none match, it puts an `explain` job on the queue for the AI.
5. worker publishes `incident:new` and later `report:ready` on Redis. api forwards them to the user's browser over Socket.IO, and the `alerts` queue sends a Discord, Slack or email message.
6. The user opens the report: what happened, why (with evidence), how to fix it now, how to prevent it, and the replay.

### Data model (MongoDB)

| Collection | Main fields | Notes |
| --- | --- | --- |
| `users` | `email`, `passwordHash`, `createdAt` | Passwords hashed with bcrypt |
| `servers` | `userId`, `name`, `status` (pending, online, offline), `keyHash`, `enrollTokenHash`, `enrollExpiresAt`, `discovered` (services, containers, ports, software), `os`, `agentVersion`, `lastSeenAt` | `keyHash` is SHA-256 of the API key; the key itself is never stored |
| `metrics` | `t`, `meta.serverId`, `cpu`, `memUsedPct`, `swapUsedPct`, `diskUsedPct`, `load1`, `netInKb`, `netOutKb` | Time-series collection; deleted after 7 days |
| `processes` | `t`, `meta.serverId`, `top` (name, pid, cpu, memMb) | Time-series; top 10 processes every 5 seconds; 7 days |
| `logs` | `t`, `serverId`, `source`, `level`, `line` | A normal collection, because time-series collections can't have a text index. TTL index on `t` (7 days), compound index on `serverId + source + t`, text index on `line` |
| `incidents` | `serverId`, `kind` (crash, threshold), `title`, `severity`, `status` (open, resolved), `startedAt`, `window` (from, to), `evidenceId`, `reportId` | One per crash or threshold breach |
| `evidence` | `incidentId`, `collectedAt`, `checks` (id, ok, facts, raw output trimmed to 4 KB) | Secrets removed by the agent before sending |
| `reports` | `incidentId`, `source` (rule or ai), `ruleId`, `confidence`, `whatHappened`, `why`, `evidenceLines`, `fixNow` (text + command), `prevent`, `feedback` | What the user reads |
| `alertChannels` | `userId`, `type` (discord, slack, email), `target` (encrypted), `enabled` | Webhook URLs encrypted at rest |

### Agent endpoints (ingest, `ingest.yourdomain.com`)

| Method and path | Body | Answer |
| --- | --- | --- |
| `POST /v1/enroll` | One-time enrollment token, hostname, OS | `serverId` and the permanent API key (sent only this once) |
| `POST /v1/discovery` | Services, containers, ports, software found | `202` |
| `POST /v1/ingest` | A batch of metrics, top processes and log lines (gzip allowed) | `202` |
| `POST /v1/evidence` | An evidence bundle after a crash | `202` |

### Dashboard endpoints (api, `yourdomain.com/api`)

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Servers | `GET /servers`, `POST /servers` (returns the install command), `GET /servers/:id`, `DELETE /servers/:id`, `POST /servers/:id/rotate-key` |
| Data | `GET /servers/:id/metrics?from&to&step`, `GET /servers/:id/logs?source&level&from&to&q&cursor` |
| Incidents | `GET /servers/:id/incidents`, `GET /incidents/:id` (report + evidence), `GET /incidents/:id/replay`, `POST /incidents/:id/resolve`, `POST /incidents/:id/feedback` |
| Alerts | `GET /alert-channels`, `POST /alert-channels`, `DELETE /alert-channels/:id`, `POST /alert-channels/:id/test` |

### Queues and live events

| Name | Type | Producer → consumer | Carries |
| --- | --- | --- | --- |
| `batches` | BullMQ queue | ingest → worker | Metric, process and log batches |
| `evidence` | BullMQ queue | ingest → worker | Evidence bundles |
| `explain` | BullMQ queue | worker → worker | Incidents that need the AI |
| `alerts` | BullMQ queue | worker → worker | Messages to send to alert channels |
| `live:server:<id>` | Redis pub/sub channel | worker → api | `metrics`, `log`, `status`, `incident:new`, `report:ready` |
| `server:<id>` | Socket.IO room | api → browser | The same events, only to that server's owner |

## Prompt 0: The master context file (`CLAUDE.md`)

Create an empty repo, save this as `CLAUDE.md` in its root, and commit it. Claude Code reads it at the start of every session, so every prompt after this one is short and stays consistent.

```markdown
# Blackbox: project context

## What we are building
Blackbox is a self-hosted "flight recorder" for Linux servers. A small agent on each
server records CPU, memory, disk, network, top processes and logs every 5 seconds.
When something crashes, the agent automatically investigates the way an experienced
DevOps engineer would (kernel log, memory, disk, the service's own logs, recent
changes, config checks, ports, certificates, clock) and sends an evidence bundle.
Blackbox turns it into a plain-English report: what happened, why (with evidence),
how to fix it now (copyable commands), how to prevent it, plus an animated replay
of the last 10 minutes. Users need no DevOps knowledge: they paste one install
command, and the agent discovers services and logs by itself.
Codename in code: blackbox. Display name comes from the APP_NAME setting.

## Your role and how you work
- Work like a careful SDE-1 on a strong team, held to senior review standards.
- Before coding, write a short plan (files to add or change, key decisions, open
  questions) and wait for my OK.
- Follow this file. Never invent requirements. If something is unclear or this file
  seems wrong, ask.
- Small, focused changes. Explain non-obvious decisions in your summary.
- End every task with: what you built, how to run it, how to test it, what's left.

## Architecture
- agent (Python 3.10+, psutil, httpx): runs on users' servers. Enrolls once,
  discovers services, records every 5 s, detects crashes, runs the investigation
  checklist, sends batches and evidence to ingest. Only reads, never changes things.
- ingest (Node.js, Express, TypeScript, port 4100): receives agent data, checks the
  API key (SHA-256 hash, cached in Redis), validates with Zod, enqueues to BullMQ,
  replies 202 fast. Never writes to MongoDB directly.
- worker (Node.js, TypeScript, BullMQ, metrics port 9464): stores data, detects
  threshold incidents, runs diagnosis rules, calls the AI explainer for unmatched
  incidents, sends alerts, publishes live events on Redis pub/sub.
- api (Node.js, Express, TypeScript, Socket.IO, port 4000): dashboard backend,
  auth, servers, metrics, logs, incidents, replay, alert channels, live updates.
- web (Next.js App Router, port 3000): landing page and dashboard.
- crashlab (Node.js, port 5000): demo app that misbehaves on purpose.
- MongoDB (Atlas in the cloud, Docker locally) and Redis (Docker).

## Tech stack
TypeScript (strict) with ESM, npm workspaces, Express, Zod, BullMQ, ioredis,
mongodb (official driver), pino, prom-client, Socket.IO with the Redis adapter,
Vitest and Supertest, Next.js, Tailwind CSS, shadcn/ui, Motion, uPlot,
React Three Fiber, Playwright, Python with psutil, httpx and pytest.

## Repo layout
apps/web, services/api, services/ingest, services/worker, agent, demo/crashlab,
packages/shared (Zod schemas, types, constants), deploy (DevOps files, later),
docs (architecture.md, runbook.md, adr/), Makefile, .env.example, CLAUDE.md.

## Engineering rules (every service)
1. Config only from environment variables, validated with Zod at startup. Missing
   or wrong values print one clear message and exit (fail fast).
2. Routes /healthz (alive), /readyz (dependencies connected), /version (git SHA from
   GIT_SHA), /metrics (Prometheus).
3. Logs: pino JSON to stdout, with a request id. Never log secrets, API keys or
   full request bodies.
4. Graceful shutdown on SIGTERM: stop accepting work, finish in-flight work
   (max 25 s), close connections, exit 0.
5. Stateless: nothing important kept in memory or on local disk.
6. Validate every input with the shared Zod schemas. Limit body sizes.
7. Errors: throw AppError(code, message, httpStatus). The API error shape is
   { "error": { "code", "message", "details"? } }. Never leak stack traces.
8. Times are ISO-8601 UTC strings in JSON and Date objects in MongoDB.
9. Security: bcrypt for passwords, SHA-256 for API keys and enrollment tokens,
   httpOnly secure cookies, rate limits on login and ingest, helmet, strict CORS.
10. Tests: unit tests for logic, integration tests for every route, no real
    external calls (AI and webhooks are mocked).

## Code style
No "any". Small functions with names that say what they do. Comments explain why,
not what. One module per concern. Prefer clarity over cleverness.

## Local commands
make deps (MongoDB + Redis in Docker), make dev (all services with hot reload),
make lint, make typecheck, make test, make e2e, make seed.

## Definition of done
Builds, lint, typecheck and tests pass. New settings are in .env.example. The
README or docs are updated. No TODO without a linked GitHub issue. Summary given.

## Never
Commit secrets. Disable a test to make it pass. Add a dependency without saying
why. Make the agent change anything on a user's server. Send secrets to the AI.
```

## Prompt 1: Monorepo scaffold and tooling

**Branch:** `feat/p01-scaffold` · **Builds:** the empty skeleton every later prompt fills in.

```text
Read CLAUDE.md first. Task: set up the monorepo skeleton and developer tooling.
No business logic yet.

Build:
1. npm workspaces for apps/web, services/api, services/ingest, services/worker,
   demo/crashlab and packages/shared. Node 24 LTS, recorded in .nvmrc and
   "engines".
2. A shared tsconfig.base.json (strict, ESM, NodeNext) that every TypeScript
   package extends.
3. ESLint (flat config, typescript-eslint) and Prettier at the root, the same rules
   everywhere.
4. Vitest at the root with one passing example test per package.
5. For each Node service, a minimal Express app with only the routes from rule 2 in
   CLAUDE.md (/healthz, /readyz, /version, /metrics), config validated with Zod
   (fail fast), a pino logger, and graceful shutdown on SIGTERM. Put this shared
   setup in packages/shared/src/server/ so it isn't copied four times.
6. apps/web: a new Next.js App Router project with Tailwind CSS and a placeholder
   home page. Don't style it yet.
7. agent/: a Python package skeleton (pyproject.toml, src/blackbox_agent/,
   tests/) with pytest, ruff and one passing test.
8. docker-compose.deps.yml with only MongoDB 7 and Redis 7 for local development,
   with volumes and healthchecks.
9. A Makefile with: deps, dev (all services with hot reload in parallel), lint,
   typecheck, test, format.
10. .env.example listing every variable so far, with safe fake values and a
    one-line comment for each.
11. .gitignore, .editorconfig, a README with a quick start, and docs/adr/0001-
    monorepo.md explaining why one repo.
12. Husky + lint-staged: run lint and format on staged files before each commit.

Done when:
- make deps && make dev starts every service; curl localhost:4000/healthz,
  :4100/healthz and :3000 all answer.
- make lint typecheck test all pass.
- Stopping a service with Ctrl+C logs a clean shutdown message.
- Starting a service with a required variable missing prints a clear error and
  exits with code 1.

Start by showing me your plan and the final folder tree.
```

## Prompt 2: Shared data contracts

**Branch:** `feat/p02-contracts` · **Builds:** the one source of truth for every message between services. Get this right and the rest goes much faster.

```text
Read CLAUDE.md. Task: write the shared data contracts in packages/shared, as Zod
schemas with TypeScript types inferred from them, plus a JSON Schema export so the
Python agent can validate against the same contracts.

Schemas (all under a v1 namespace):
1. EnrollRequest / EnrollResponse: token, hostname, os (name, version, kernel),
   agentVersion -> serverId, apiKey.
2. Discovery: services (name, unit, state), containers (name, image, state),
   ports (port, protocol, process), software (name, version, logPaths).
3. Batch: serverId, sentAt, metrics[] (t, cpu, memUsedPct, swapUsedPct,
   diskUsedPct, load1, netInKb, netOutKb), processes[] (t, top: name, pid, cpu,
   memMb), logs[] (t, source, level: debug|info|warn|error|fatal, line max 4000
   chars). Limits: max 120 metric points, 5000 log lines per batch.
4. EvidenceBundle: serverId, crash (kind: service_failed | container_exit |
   oom_kill | manual, target, exitCode?, signal?, at), checks[] (id, ok,
   durationMs, facts: record of string|number|boolean, raw max 4 KB, error?),
   collectedAt. Check ids are a fixed enum: what_died, kernel_log, memory, disk,
   inodes, cpu_load, service_logs, recent_changes, config_check, ports, network,
   certificates, auth_log, clock.
5. Incident, Report (source rule|ai, ruleId?, confidence high|medium|low,
   whatHappened, why[], evidenceLines[], fixNow[] (text, command?), prevent),
   Feedback (helpful boolean, comment?).
6. Live events: a discriminated union on "type": metrics, log, status,
   incident:new, report:ready.
7. API error shape and the error codes enum.
8. Constants: batch interval 5 s, data kept 7 days, replay window 10 minutes,
   queue names (batches, evidence, explain, alerts), Redis channel helpers.

Also:
- A tiny script that writes the JSON Schemas to agent/schemas/ (npm run
  schemas:export), and a CI-friendly check that they're up to date.
- Tests: valid examples pass, and wrong ones fail with readable messages
  (missing field, wrong type, too many items, oversized line).
- Example JSON fixtures in packages/shared/fixtures/, which later prompts reuse in
  their tests.

Done when: make test passes, the fixtures validate, and the agent/schemas files
exist. Show me the plan first, including the full list of schema names.
```

## Prompt 3: Agent part 1, enrollment, discovery and recording

**Branch:** `feat/p03-agent-recording` · **Builds:** the agent's always-on, lightweight recording mode, and the one-command install.

```text
Read CLAUDE.md. Task: build the agent's enrollment, discovery and recording mode
in agent/. The investigation mode comes in the next prompt; leave a clean hook
for it.

Build:
1. Enrollment: on first start, if /etc/blackbox/api-key doesn't exist, read the
   one-time token passed by the installer, call POST /v1/enroll, save the API key
   to /etc/blackbox/api-key (mode 600, owner blackbox-agent), and never print it.
2. Settings: only two are required (ingest URL and key file path), from
   /etc/blackbox/agent.yaml or environment variables. Everything else is
   discovered. An optional "extra_logs" list lets users add unusual log files.
3. Discovery (at start and every 10 minutes, sent to POST /v1/discovery):
   running systemd services (systemctl list-units --type=service --output=json),
   listening ports (psutil.net_connections), containers (from journald
   CONTAINER_NAME entries; never use the Docker socket), and known software with
   their standard log paths (nginx, apache2, mysql, postgresql, redis, mongod).
4. Recording, every 5 seconds: CPU, memory, swap, disk usage of /, load average,
   network in/out since last tick (psutil), and the top 10 processes by memory.
5. Logs: follow the journal with "journalctl -f -o json" and a saved cursor in
   /var/lib/blackbox-agent/cursor, so a restart doesn't resend or skip lines.
   Also tail the discovered log files, handling log rotation (inode change).
   Work out the level from JSON "level" fields or the journal PRIORITY, falling
   back to keywords (ERROR, WARN, FATAL, panic). Map each line to a "source"
   (unit or container or file name).
6. Sender: build batches matching the shared Batch schema, gzip them, POST to
   /v1/ingest with the X-API-Key header. On failure, keep batches in a bounded
   in-memory buffer (max 720, about 1 hour) and retry with exponential backoff
   plus jitter. If the buffer is full, drop the oldest and log a warning.
7. Self-limits: log the agent's own CPU and memory every minute. It must stay
   under 1% CPU and 50 MB of memory on an idle server.
8. Packaging: agent/install.sh, which (given --token) creates the blackbox-agent
   system user (groups: systemd-journal, adm), installs into
   /opt/blackbox-agent/venv, writes the config and a systemd unit with
   CPUQuota=5%, MemoryMax=100M and Restart=always, then enables and starts it.
   It must be safe to run twice (idempotent), and the script must be easy to read.
9. Tests (pytest): batch building, level detection, cursor handling, rotation
   handling, retry and backoff (fake clock), and schema validation against
   agent/schemas. Mock the network and system calls.

Done when: on an Ubuntu VM, install.sh with a token from a stub enroll endpoint
starts the service; systemctl status blackbox-agent shows it running; batches
arrive at a local echo server every 5 seconds; and pytest passes. Show me your
module layout and plan first.
```

## Prompt 4: Agent part 2, crash detection and investigation

**Branch:** `feat/p04-agent-investigation` · **Builds:** the heart of the product: the agent notices a crash and gathers the evidence an experienced engineer would.

```plain
Read CLAUDE.md and the agent code from the last prompt. Task: add crash detection
and the investigation checklist.

1. Detectors (watching the same journal stream, no extra polling):
   - service_failed: systemd messages such as "Failed with result" or "entered
     failed state" (use the UNIT field)
   - oom_kill: kernel messages "Out of memory: Killed process <pid> (<name>)"
   - container_exit: container stop/die entries with a non-zero exit code
   - manual: a test trigger (blackbox-agent investigate --target <name>)
   Debounce: one investigation per target per 2 minutes.
2. Investigation: when a detector fires, run every check in parallel, each with a
   5-second timeout, and finish the whole bundle within 15 seconds. A failing
   check records its error and never stops the others. Each check returns
   {id, ok, durationMs, facts, raw} matching the shared EvidenceBundle schema:
   - what_died: unit or container state, exit code, signal, restart count, uptime
   - kernel_log: journalctl -k, last 10 minutes, matched lines only
   - memory: used, available, swap, the top 5 processes now
   - disk / inodes: df -h and df -i for every real mount; when a disk is above
     90%, the 5 biggest folders under /var (du with a time limit)
   - cpu_load: load averages vs CPU count, top 5 by CPU
   - service_logs: the last 200 lines of the crashed unit or container
   - recent_changes: last deploy marker file if present, packages from
     /var/log/apt/history.log in the last 24 h, files changed under /etc in the
     last 2 h, last boot time
   - config_check: nginx -t if nginx exists (via a sudoers rule), systemd unit
     load errors
   - ports: listening sockets, plus whether the crashed service's usual port is
     now free or taken by another process
   - network: DNS lookup of the ingest host, the default route
   - certificates: expiry of certificates found in nginx config and
     /etc/letsencrypt/live
   - auth_log: failed SSH logins in the last 10 minutes from /var/log/auth.log
   - clock: timedatectl sync status
3. Redaction before sending: mask anything that looks like a password, token,
   API key, private key, connection string or bearer header in facts and raw
   output. Unit-test it against a list of real-looking examples.
4. Send the bundle to POST /v1/evidence with the same retry logic as batches,
   with evidence jumping ahead of normal batches in the queue.
5. Permissions: the agent stays a normal user. Add
   agent/packaging/sudoers.d/blackbox-agent, allowing only "/usr/sbin/nginx -t"
   with no password, and have install.sh install it after checking it with
   visudo -c.
6. Tests: each check with recorded sample command outputs in tests/fixtures/
   (realistic OOM kill, full disk, nginx config error, expired certificate),
   detector parsing, debounce, timeouts, redaction.

Done when: on the VM, stopping a test service with an error
(systemctl kill --signal=SIGKILL test.service) produces one evidence bundle within
15 seconds with every check present; a memory hog script triggers oom_kill with
the kernel line in kernel_log; and pytest passes. Plan first.
```

## Prompt 5: Ingest service

**Branch:** `feat/p05-ingest` · **Builds:** the fast front door for every agent.

```text
Read CLAUDE.md. Task: build services/ingest. It must stay fast and simple: check,
validate, enqueue, reply. It never writes to MongoDB, with one exception
(enrollment, below).

1. POST /v1/enroll: hash the token (SHA-256) and find a server whose
   enrollTokenHash matches and enrollExpiresAt is in the future. Create the API
   key ("bb_" + 32 random bytes, base64url), save only its SHA-256 as keyHash,
   clear the token so it works once, set status online, and return serverId plus
   apiKey. The token is single-use and expires in 1 hour. This is the only route
   that touches MongoDB; keep it in its own module.
2. Auth middleware for the other routes: read X-API-Key, hash it, look it up in
   Redis (cache for 5 minutes, including "not found" answers for 1 minute, so
   attackers can't flood MongoDB), fall back to MongoDB, and attach serverId to
   the request. Use timing-safe comparison. Answer 401 with the standard error
   shape on failure.
3. Accept gzip request bodies (Content-Encoding: gzip). Limit raw bodies to 1 MB
   and unzipped bodies to 5 MB, to block "zip bomb" uploads.
4. POST /v1/discovery, /v1/ingest, /v1/evidence: validate with the shared
   schemas, check that the body's serverId matches the key's server, add
   receivedAt, and enqueue to the right BullMQ queue (batches or evidence) with
   a job id that prevents duplicates (serverId + sentAt). Evidence jobs get high
   priority. Reply 202 with {accepted: true}.
5. Rate limit per API key in Redis: 30 requests per minute normally, enough for
   one batch every 5 s with retries. Reply 429 with a Retry-After header.
6. /readyz checks Redis and MongoDB. /metrics exports: requests by route and
   status, request duration histogram, enqueue failures, auth failures.
7. Tests (Vitest + Supertest, using the local Redis and a test MongoDB database):
   enroll happy path, expired token, reused token, bad key, wrong serverId,
   invalid batch, gzip body, zip bomb rejected, rate limit, duplicate job
   ignored, and the queue receiving the job.
8. A small load script (autocannon) and a note in docs with the result: p95
   latency at 200 requests per second on your laptop.

Done when: tests pass; the real agent from Prompt 3 enrolls against it and its
batches appear in the BullMQ queue (check with redis-cli or a tiny script); p95
stays under 50 ms locally at 200 rps. Plan first.
```

## Prompt 6: Worker part 1, storage and threshold incidents

**Branch:** `feat/p06-worker-storage` · **Builds:** saving everything efficiently, live updates, and incidents from warning signs before anything crashes.

```text
Read CLAUDE.md and the system design in docs/architecture.md. Task: build the
first half of services/worker.

1. Database setup script (npm run db:setup, safe to run again): create the
   metrics and processes time-series collections (timeField t, metaField meta,
   granularity seconds, expireAfterSeconds 7 days); the logs collection with a
   TTL index on t (7 days), a compound index {serverId, source, t: -1} and a text
   index on line; and indexes for servers, incidents, evidence and reports.
2. "batches" consumer: bulk insert (insertMany, ordered: false) metrics,
   processes and logs; update servers.lastSeenAt and status. Concurrency 10. It
   must be idempotent: a retried job must not create duplicates (use the job id
   in a processedBatches collection with a 1-day TTL, or deterministic _ids).
3. "discovery" handling: save the latest inventory on the server document.
4. Offline detection: a repeatable BullMQ job every 30 s marks servers offline
   after 60 s with no data, and online again when data returns. Publish a status
   event.
5. Threshold incidents (not crashes), checked after each batch from a short
   rolling window kept in Redis:
   - memory above 90% for 60 s
   - disk above 95%
   - more than 50 error-level log lines in 60 s from one source
   - CPU above 95% for 5 minutes
   One open incident per server and rule at a time; auto-resolve after 10
   minutes back to normal. Incident window = 10 minutes before to now.
6. Live events: after saving, publish to Redis channel live:server:<id> the
   latest metric point, new log lines (max 50 per message, errors first) and
   status changes, using the shared live-event schema.
7. Retries: 5 attempts with exponential backoff. Failed jobs are kept (not
   deleted) so they can be inspected and retried later. Log every final failure
   with the job id.
8. /metrics: jobs processed and failed per queue, processing time, queue waiting
   count (KEDA will use this later), incidents opened.
9. Tests: inserting fixtures, idempotency on retry, each threshold rule (with
   a fake clock), auto-resolve, offline detection, live event shape.

Done when: with the agent running, metrics and logs fill up in MongoDB; running
"stress --vm 1 --vm-bytes 90%" on the VM opens a memory threshold incident that
auto-resolves after it stops; and tests pass. Plan first.
```

## Prompt 7: Worker part 2, diagnosis rules, AI explainer, alerts

**Branch:** `feat/p07-worker-diagnosis` · **Builds:** turning evidence into the plain-English report, the thing users actually come for.

```text
Read CLAUDE.md. Task: build the diagnosis engine, the AI explainer and alerts in
services/worker.

1. "evidence" consumer: create a crash incident (title from the crash kind and
   target), save the evidence, publish incident:new, then run diagnosis.
2. Diagnosis rules live in services/worker/rules/*.yaml, so anyone can add one
   without touching code. Each rule has: id, title, when (a list of conditions,
   all must match), why, fixNow (text + optional command, with placeholders like
   {{target}} and {{biggest_folder}}), prevent, and confidence. Supported
   conditions: fact comparisons (check.fact >= / <= / == / != value),
   log_contains (regex across kernel_log and service_logs), crash_kind_is, and
   check_failed. Validate every rule file at startup with Zod; a broken rule stops
   startup with a clear message.
3. Write these first 12 rules, each with a fixture-based test:
   oom_memory_leak, oom_server_too_small, disk_full_docker_logs,
   disk_full_general, inodes_exhausted, port_already_in_use,
   nginx_config_error, certificate_expired, db_unreachable (connection errors in
   service logs), missing_env_variable, crash_after_package_update,
   clock_not_synced.
   When several rules match, pick the highest confidence, then the most
   conditions matched. Report evidenceLines: the exact log lines and facts
   that made the rule match.
4. No match: put an "explain" job on the queue. The AI explainer builds a prompt
   from the evidence (secrets already masked, raw output trimmed), asks for JSON
   in the Report shape, validates the answer with Zod (one retry on bad JSON),
   and saves it with source "ai" and confidence at most "medium".
   AI_MODE=mock returns a fixed fake report for development and tests.
   AI_MODE=real uses the provider set in the environment. Cost guards: at most
   20 AI calls per user per day, a 30-second timeout, and token counts logged.
5. Threshold incidents (from Prompt 6) also get a report, using rules that
   check metrics instead of evidence (for example memory_climbing_steadily).
6. After saving a report, publish report:ready and put an "alerts" job on the
   queue.
7. Alerts consumer: send a short message (server, what happened, one-line fix,
   link to the report) to each enabled channel. Discord and Slack use webhook
   URLs; email uses SMTP settings from the environment. Decrypt the webhook URL
   just before use (AES-256-GCM with a key from ALERTS_ENCRYPTION_KEY). Send at
   most 1 alert per server per incident, and at most 10 per hour per user.
8. Tests: the rules engine (matching, priority, placeholders), all 12 rule
   fixtures, a rule file that fails validation, AI mock mode, AI bad-JSON retry,
   alert formatting, rate limits, encryption round trip. No real network calls.

Done when: the full chain works on the VM. Kill a test service, and within 30
seconds there's an incident with a rule-based report in MongoDB and a message in
a test Discord channel. Plan first, and show me one complete rule file.
```

## Prompt 8: Api service

**Branch:** `feat/p08-api` · **Builds:** everything the dashboard needs, with security checks on every route.

```text
Read CLAUDE.md and the endpoint tables in docs/architecture.md. Task: build
services/api, all routes under /api.

1. Auth: signup and login (email + password, bcrypt cost 12, Zod rules for
   password strength), session as a signed JWT in an httpOnly, Secure,
   SameSite=Lax cookie (7 days), logout, GET /auth/me. Rate limit login to 5
   tries per 15 minutes per email + IP. Accept only JSON requests and check the
   Origin header on changes (protects against CSRF).
2. Ownership on every route: a user can only see their own servers, incidents
   and channels. Return 404 (not 403) for other people's ids, so ids can't be
   probed. Write a test that tries to read another user's incident (IDOR test).
3. Servers: POST /servers creates a pending server plus a one-time enrollment
   token (32 random bytes, only its hash stored, expires in 1 hour) and returns
   the ready-to-copy install command:
   curl -fsSL https://<PUBLIC_URL>/install.sh | sudo bash -s -- --token <token>
   Also: list (status, lastSeenAt, latest metrics), detail (with the discovered
   inventory), delete (removes the server's data), and rotate-key (new
   enrollment token, old key revoked immediately and Redis cache cleared).
4. GET /servers/:id/metrics?from&to&step: MongoDB aggregation with
   $dateTrunc binning (avg and max per bucket). Pick the step automatically so
   any range returns at most 600 points.
5. GET /servers/:id/logs?source&level&from&to&q&cursor&limit: filters, level
   meaning "this level and above", text search on q, newest first, cursor
   pagination on (t, _id), limit max 200. Also GET /servers/:id/log-sources
   for the filter dropdown.
6. Incidents: list per server (status filter), detail (incident + report +
   evidence), replay (for the 10-minute window: metrics at 5 s resolution,
   process snapshots, logs up to 2000 lines with errors kept first), resolve,
   and feedback (helpful yes/no + comment).
7. Alert channels: list, create (validate the URL format per type, encrypt
   before saving, never return the full URL, only the last 4 characters), delete,
   and test (queues a test alert).
8. Live updates with Socket.IO on /api/socket.io: authenticate the handshake
   with the session cookie, use the Redis adapter, and let a client join
   room server:<id> only if it owns that server. Subscribe to Redis
   live:server:* with psubscribe and forward each event to its room.
9. OpenAPI: generate the spec from the Zod schemas and serve docs at /api/docs
   in development only.
10. Tests: auth flows, login rate limit, ownership/IDOR, add-server and the
    install command, metrics bucketing, logs filters and pagination, replay shape,
    alert channel masking, socket auth and room isolation.

Done when: tests pass, and with everything running you can sign up with curl,
add a server, enroll the VM agent with the returned command, and watch live
events arrive in a small Socket.IO test script. Plan first.
```

## Prompt 9: Design system and landing page

**Branch:** `feat/p09-design-landing` · **Builds:** the look and feel of the whole product, and a landing page that makes people say "wow".

```text
Read CLAUDE.md. Task: create the design system in apps/web and build the landing
page. Act as a product-minded engineer with a strong eye for design: every
screen should feel like the cockpit of a modern aircraft, calm and dark, with
one bright signal colour. Not a generic dashboard template.

Design system:
1. Tokens as CSS variables + Tailwind theme:
   background #07080A, surface-1 #0E1013, surface-2 #15181D, border #22262D,
   text #EDEFF2, text-muted #8B929C, accent #FF6A1A ("recorder orange", because
   real flight recorders are orange), ok #2FD27E, warn #F7B32B, danger #FF4D4F,
   info #4DA3FF. Use accent sparingly: live signals, the main action, the crash
   moment.
2. Type: Geist Sans for the interface, Geist Mono for numbers, logs and commands
   (via next/font), with tabular numbers wherever values change. A clear scale
   from 12 to 56 px.
3. Spacing on a 4 px grid, corner radius 10 px for cards and 8 px for controls,
   1 px borders, no heavy shadows. A very subtle grain texture over the background.
4. Motion tokens: 150 ms fast, 240 ms base, 400 ms slow, easing
   cubic-bezier(0.2, 0.8, 0.2, 1), springs (stiffness 300, damping 30). Motion
   explains change (something arrived, moved or broke); never decoration for its
   own sake.
5. Components (shadcn/ui as the base, restyled): Button, Card, Badge, StatusDot
   (with a heartbeat pulse when live), NumberTicker (rolls to new values),
   Sparkline (uPlot, canvas), CommandChip (monospace command with a copy button
   and a "Copied" check animation), Tabs, Tooltip, Dialog, Toast, Skeleton,
   EmptyState.
6. A /design page (development only) showing every token and component in all
   states. It is our living style guide.

Landing page (/), a scroll story:
1. Hero: "Your server crashed. Here's exactly why." with a one-line subtitle, a
   slowly turning 3D black box (React Three Fiber; matte orange, a soft glowing
   waveform on its side), the main action "Add your first server" and the
   install command in a CommandChip.
2. The problem: a terminal full of scrolling logs that blurs into noise, then
   one red line lights up.
3. How it works: three steps (paste one command, it records quietly, when it
   breaks it explains), with a connecting line that draws itself on scroll.
4. The replay demo, the most important section: a self-playing mini replay
   using recorded sample data. Memory climbs, a red crash flash, then the report
   types itself out.
5. What it checks: the 14 investigation checks as a grid of small cards that
   appear in a quick stagger.
6. Open source and self-hosted, a GitHub link, then a final call to action and
   the footer.

Rules:
- Performance: load the 3D scene lazily, only on desktop and only without
  reduced motion, with a static image otherwise. LCP under 2.5 s. Lighthouse
  performance at least 90, accessibility 100.
- Accessibility: WCAG AA contrast, visible focus rings in accent, full keyboard
  use. prefers-reduced-motion turns off scroll animations and rotation.
- Animate only transform and opacity. Responsive at 375, 768, 1280 and 1920 px.
- No copyrighted images or other brands' logos. Draw everything yourself.

Done when: /design shows everything; the landing page meets the Lighthouse
scores on a production build (next build && next start); it works with reduced
motion and on a 375 px phone. Plan first, with a short design rationale.
```

## Prompt 10: App screens: onboarding, dashboard, server details, logs

**Branch:** `feat/p10-app-screens` · **Builds:** everything a signed-in user sees, except the incident report.

```text
Read CLAUDE.md and use only the design system from /design. Task: build the
signed-in app in apps/web, connected to the real api.

Foundations:
- A typed api client generated from the OpenAPI spec, TanStack Query for data
  fetching and caching, and one useLiveServer(serverId) hook wrapping Socket.IO
  (join the room, merge events into the query cache, reconnect cleanly).
- Route protection in Next.js middleware: no session means a redirect to /login.
- Every screen has designed loading (skeletons), empty and error states. Never a
  blank page or a raw error.

Screens:
1. /signup and /login: centred card, inline validation, clear error messages.
2. App shell: slim left sidebar (Overview, Servers, Incidents, Settings), a top
   bar with the account menu, and page transitions using shared layout animation.
3. /app (Overview): a grid of server cards. Each card shows the name, a status
   dot that pulses with every batch received, CPU/memory/disk as NumberTickers,
   a 10-minute memory sparkline that slides left as live points arrive, and an
   open-incident badge. A strip at the top shows open incidents across all
   servers.
4. /app/servers/new (onboarding, the first impression):
   step 1, name the server; step 2, the install command in a big CommandChip
   with "Run this on your server"; step 3, a waiting state with a calm radar
   pulse and "Waiting for your server to connect...", updated live. When the
   agent enrolls, a short success animation plays and the discovered services,
   ports and log sources appear one by one. Finish with "You're all set, we'll
   tell you when something breaks".
5. /app/servers/[id], with tabs:
   - Overview: live charts (uPlot) for CPU, memory, disk and network with range
     buttons (15 m, 1 h, 6 h, 24 h, 7 d); incident markers on the time axis
     that link to the report.
   - Services: the discovered inventory with states and ports.
   - Logs: filters for source, level (this level and above), time range and
     search; a virtualised list (only visible rows rendered) in Geist Mono with
     level colours; infinite scroll using the api cursor; a Live toggle that
     streams new lines in with a soft highlight and pauses auto-scroll when the
     user scrolls up ("12 new lines" button). Clicking a line opens the replay
     at that second.
   - Incidents: the list with status, title, time and confidence badge.
   - Settings: rotate key (with a confirm dialog), delete server.
6. /app/settings: alert channels (add Discord, Slack or email; send a test; show
   only the masked URL) and account (change password, log out).

Quality: keyboard shortcuts (g o for overview, / to focus log search), WCAG AA,
reduced motion respected, responsive down to 375 px (the sidebar becomes a bottom
bar), and Playwright component or page tests for onboarding and the log filters.

Done when: with the agent running on the VM, you can sign up, add the server,
watch it connect live, see live charts, and filter and live-tail its logs, all
without touching the database or curl. Plan first, with a wireframe sketch
(ASCII is fine) of each screen.
```

## Prompt 11: Incident report and replay page

**Branch:** `feat/p11-report-replay` · **Builds:** the star of the product, and the screen in every demo video.

```text
Read CLAUDE.md and use the design system. Task: build /app/incidents/[id], the
incident report and replay. A stressed person with no DevOps experience must
understand within 10 seconds what broke and what to do.

Layout (desktop: report on the left, replay on the right; mobile: report first,
then replay):

1. Header: server name, the target that crashed, the crash time, a severity
   badge, a confidence badge ("Rule match, high confidence" or "AI explanation,
   medium confidence"), and buttons: Mark fixed, Copy link.
2. Report, in this order, each as a clear section:
   - What happened: one or two sentences in large type.
   - Why: the explanation, then the evidenceLines shown as quoted monospace
     lines, each labelled with its source (kernel log, service log, disk check).
     Hovering one highlights the matching moment in the replay.
   - Fix it now: numbered steps; each command in a CommandChip with copy.
   - Prevent it: the longer-term fix.
   - Raw evidence: collapsed by default; each check with ok/failed, facts and
     raw output.
   - Feedback: "Was this explanation correct?" Yes / No, plus an optional comment.
   While an AI report is still being written, show a skeleton with "Analysing
   the evidence..." and animate the text in when report:ready arrives live.
3. Replay (data from GET /incidents/:id/replay):
   - Stacked uPlot charts sharing one time axis: memory, CPU, disk, plus a log
     density strip (bars per 5 s, red for errors).
   - A timeline scrubber under the charts with a playhead. Play/pause, speed
     (1x, 4x, 16x), and keyboard control (space to play, arrow keys move 5 s,
     shift + arrows move 1 minute).
   - As the playhead moves, the charts reveal data up to that moment, a
     "processes at this second" panel updates the top 5 with animated bars, and
     the log panel scrolls to show lines at that time.
   - The crash moment: a red vertical marker; when the playhead reaches it, a
     brief red flash across the replay (skipped with reduced motion) and the
     crash event is highlighted in the logs.
   - Opening from a log line (?t=<timestamp>) starts the playhead at that second.
4. Performance: keep 10 minutes of 5-second data smooth at 60 fps. Update the
   playhead with requestAnimationFrame, avoid React re-rendering every frame (use
   refs and uPlot's own API), and virtualise the log panel.
5. Accessibility: the scrubber is a proper slider with aria-valuetext ("14:02:05,
   memory 87%"), every action works from the keyboard, and the report is fully
   readable without the replay.
6. Tests: Playwright tests for the report sections, copy buttons, feedback, a
   live AI report arriving, playhead keyboard control, and opening at ?t=.

Done when: killing the crashlab service on the VM gives a report that a
non-technical friend can read and follow, and the replay plays smoothly with the
crash flash. Record a 30-second screen capture; it is your first demo video.
Plan first, with an ASCII layout for desktop and mobile.
```

## Prompt 12: Crashlab demo, seed data, end-to-end test, README

**Branch:** `feat/p12-demo-e2e` · **Builds:** a reliable demo, a test of the whole chain, and a repo people want to star.

**Tip:** the seed script (part 2) is useful earlier. You can run just that part before Prompt 10, so the UI has realistic data while you build it.

```text
Read CLAUDE.md. Task: finish Phase 1 with the demo app, seed data, an end-to-end
test and documentation.

1. demo/crashlab (Express, port 5000), each misbehaviour on its own route, each
   logging clearly:
   /leak (memory grows ~20 MB per second until killed), /cpu?seconds=60 (busy
   loop), /crash (logs a fatal error and exits 1), /log-storm (500 error lines a
   second for 30 s), /db-down (logs MongoServerSelectionError repeatedly, then
   exits), /missing-env (exits with "Missing required setting DATABASE_URL").
   Plus demo/crashlab/crashlab.service (systemd, Restart=no, MemoryMax=512M) and
   a demo script: scripts/demo.sh <scenario> that triggers each one on the VM.
2. Seed data: npm run seed creates a demo user (demo@blackbox.local), two servers
   with 24 hours of realistic metrics (daily rhythm, small noise), log lines from
   nginx, crashlab and sshd, and three incidents with reports (oom_memory_leak,
   disk_full_docker_logs, and one AI report). Safe to run again; it refuses to
   run when APP_ENV=prod.
3. End-to-end test (Playwright, make e2e): start deps and all services, then a
   fake agent script (Node, using the shared fixtures) enrolls with a token
   created through the UI, streams batches for 60 s, then sends an OOM evidence
   bundle. The test checks: the server shows online, live charts move, the
   incident appears live without a refresh, the report shows the
   oom_memory_leak explanation with copyable commands, feedback saves, and the
   replay opens. Run it in CI later (DevOps Phase 4).
4. Every scenario from step 1 must produce the right rule-based report on the
   VM. Fix the rules where it doesn't, and record which ones needed changes.
5. Docs:
   - README: one-line pitch, a GIF of the replay (placeholder path for now),
     the architecture diagram, features, quick start (make deps, make dev, make
     seed), how to try the demo, and a project status section.
   - docs/architecture.md: the final design, matching the code exactly.
   - docs/adr/: one record each for BullMQ, MongoDB time-series, the agent never
     using the Docker socket, rules before AI, and SHA-256 for API keys.
   - docs/rules.md: how to write a new diagnosis rule, with one full example.
   - CONTRIBUTING.md and a LICENSE file (ask me which licence).
6. A final self-review: list anything in the code that doesn't follow CLAUDE.md,
   every TODO, and the 5 riskiest parts of the system, with a reason for each.

Done when: make test and make e2e pass from a clean clone, all six demo scenarios
give correct reports on the VM, and a friend can follow the README to run it
locally. Plan first.
```

## Review checklist and hand-off to DevOps

### What you need besides your laptop

From Prompt 3 on, you need a real Ubuntu machine to test the agent: your EC2 instance (start it while testing, stop it after) or a local Ubuntu VM. The agent reads systemd, the journal and the kernel log, which don't exist on Windows or macOS.

### Check every PR before merging

- [ ] I can explain every file that changed, and why.
- [ ] `make lint typecheck test` passes, and the prompt's "done when" list is met.
- [ ] No secrets, keys or real URLs in the code. New settings are in `.env.example`.
- [ ] Every new input is validated with the shared schemas, and every new route checks ownership.
- [ ] Errors use the standard error shape, and nothing logs secrets.
- [ ] Tests cover the failure cases, not just the happy path.
- [ ] UI changes have loading, empty and error states, work with the keyboard, and respect reduced motion.
- [ ] `CLAUDE.md` and `docs/` still match the code.

### Rough time

| Prompts | Area | Estimate alongside your internship |
| --- | --- | --- |
| 0–2 | Setup and contracts | 2–3 days |
| 3–4 | Agent | 4–5 days |
| 5–8 | Backend services | 6–8 days |
| 9–11 | Design and UI | 8–10 days |
| 12 | Demo, tests, docs | 2–3 days |

That's about 4–5 weeks, a little longer than the 3 weeks in the DevOps plan. That's normal, because the agent design is now richer.

### Then move on to the DevOps plan

Once Prompt 12 is merged, development is done and the app runs on your laptop. Continue with [Blackbox: DevOps project plan](https://claude.ai/artifact/JA3t9Dpfj4zg2amaFp4Nfs) from **Phase 2 (Docker and Docker Compose)**. The health routes, graceful shutdown, environment settings and JSON logs you built here are exactly what the DevOps phases need.
