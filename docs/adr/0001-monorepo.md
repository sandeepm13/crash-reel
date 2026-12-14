# ADR 0001: one npm-workspaces monorepo

Status: accepted

## Context

Blackbox has an agent (Python), three Node services, a demo app and a Next.js web app. They all
speak the same contracts: the agent's batches and evidence, queue jobs, live events and API errors.

## Decision

One repository with npm workspaces (`apps/*`, `services/*`, `demo/*`, `packages/*`) plus the
Python `agent/`. `packages/shared` holds the Zod schemas, types and constants, and the shared
server setup (health routes, logging, metrics, shutdown) so it is written once, not four times.

- In development, services and tests import `@blackbox/shared` from source through the
  `blackbox-source` export condition (tsx `--conditions`, Vitest aliases), so changes need no
  rebuild. Production builds use the compiled `dist/` through the normal `default` condition.
- npm scripts are the source of truth; the Makefile only wraps them, so Windows contributors
  without `make` are not blocked.
- Local MongoDB and Redis run as plain processes (`scripts/deps.mjs`), not containers, so the dev
  loop works on a laptop without Docker. Containers arrive with the DevOps plan.

## Consequences

- A contract change and every consumer change land in one pull request and one CI run.
- One lockfile and one set of lint, format and TypeScript rules.
- The repo grows bigger than any single service; CI will later need path filters to stay fast.
