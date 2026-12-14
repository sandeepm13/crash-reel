# Blackbox

**A flight recorder for your Linux server. When something crashes, it tells you why, in plain English.**

You paste one install command. A small read-only agent records CPU, memory, disk, network, top processes and logs every 5 seconds. When a service dies, it investigates like an experienced DevOps engineer would (kernel log, memory, disk, the service's own logs, recent changes, config, ports, certificates, clock) and Blackbox writes the report: what happened, why (with evidence), how to fix it now (copyable commands), how to prevent it, and an animated replay of the last 10 minutes.

<!-- TODO(#1): replace with a 30-second screen capture of the report and replay -->

![Blackbox report and replay (capture coming)](docs/media/demo.gif)

## How it works

```mermaid
flowchart LR
  A[agent on your server] -->|batches, evidence| I[ingest :4100]
  I -->|BullMQ| W[worker]
  W --> M[(MongoDB)]
  W -->|live events| R[(Redis)]
  W -.->|unmatched incidents, redacted| AI[AI explainer]
  R --> API[api :4000]
  M --> API
  API -->|Socket.IO| WEB[web :3000]
  W -->|Discord, Slack, email| U[you]
```

See [docs/architecture.md](docs/architecture.md) and the decisions in [docs/adr/](docs/adr/).

## Features

- One-line install; the agent discovers services and log files by itself.
- Live dashboard: charts, logs with search, services, incidents.
- Crash reports from 17 rules (out of memory, disk full, port in use, missing setting, expired certificate and more), each with the evidence that triggered it. See [docs/rules.md](docs/rules.md).
- An AI-written report for crashes no rule matches. Your data stays in your own database, but **unmatched incidents are sent, redacted, to an AI service**; set `AI_MODE=mock` to turn that off.
- Replay: scrub through the last minutes before the crash with memory, CPU, disk, processes and logs in sync.
- Alerts to Discord, Slack or email.
- The agent only reads. It never changes anything on your server and never uses the Docker socket.

## Demo in two minutes (no containers)

```bash
npm install && cp .env.example .env
npm run deps && npm run seed && npm run dev
```

Open http://localhost:3000/login and sign in as `demo@blackbox.local` / `demo-password-1`: two servers, 24 hours of data and three incident reports. To watch a real crash, run `demo/crashlab` on a test VM with the agent ([README](demo/crashlab/README.md)). `make e2e` runs a fake agent through the whole stack.

## Status

Built: agent, ingest, worker (rules, AI explainer, alerts), api, dashboard, replay, crashlab, seed data, end-to-end test. Not yet verified on a real VM: the six crashlab scenarios and a Discord alert from a killed service. No password reset yet (only change password). Deployment files (`deploy/`) are the next plan. Licence: [MIT](LICENSE). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

## Quick start (local development, no containers)

Requirements: Node 24+ (see `.nvmrc`), Python 3.10+, Git. `make` is optional: every target is an
npm script (`make test` = `npm test`).

```bash
npm install
cp .env.example .env                  # safe fake values for local dev
npm run deps:install-redis            # Windows only, once: unpacks Memurai (Redis 7 API) into .tools/
npm run deps                          # starts mongod + Redis as local background processes
npm run db:setup -w @blackbox/worker  # collections and indexes (safe to re-run)
npm run dev                           # api :4000, ingest :4100, worker :9464, crashlab :5000, web :3000
```

Check it: `curl localhost:4000/healthz`, `curl localhost:4100/readyz`, open http://localhost:3000.
Stop with Ctrl+C; stop the databases with `npm run deps:stop`.

MongoDB runs the real `mongod` 7 binary, downloaded once by `mongodb-memory-server` into its cache;
data lives in `.data/mongo`. On Linux/macOS install `redis-server` with your package manager.
Already running MongoDB or Redis on the default ports? `npm run deps` detects and reuses them.

## Everyday commands

| Command                                      | What it does                              |
| -------------------------------------------- | ----------------------------------------- |
| `npm run deps` / `deps:stop` / `deps:status` | Local MongoDB and Redis                   |
| `npm run dev`                                | All services with hot reload              |
| `npm run lint`                               | ESLint + Python ruff                      |
| `npm run typecheck`                          | `tsc -b`, test files, and the Next.js app |
| `npm test`                                   | Vitest + pytest                           |
| `npm run format`                             | Prettier + ruff format                    |
| `npm run seed` / `make seed`                 | Demo user, servers, 24 h of data          |
| `npm run e2e:full` / `make e2e`              | Real-stack Playwright test, fake agent    |

A pre-commit hook (Husky + lint-staged) lints and formats staged files.

## Layout

`apps/web` (Next.js), `services/{api,ingest,worker}` (Express + TypeScript), `demo/crashlab`,
`packages/shared` (config, errors, schemas, and `@blackbox/shared/server` with the health routes,
logger, metrics and graceful shutdown every service uses), `agent` (Python), `docs`, `deploy`.
