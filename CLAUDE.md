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
