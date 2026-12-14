# Blackbox

Self-hosted flight recorder for Linux servers: when something crashes, it tells you exactly why.
See [CLAUDE.md](CLAUDE.md) for the design rules and [docs/](docs/) for architecture and decisions.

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

A pre-commit hook (Husky + lint-staged) lints and formats staged files.

## Layout

`apps/web` (Next.js), `services/{api,ingest,worker}` (Express + TypeScript), `demo/crashlab`,
`packages/shared` (config, errors, schemas, and `@blackbox/shared/server` with the health routes,
logger, metrics and graceful shutdown every service uses), `agent` (Python), `docs`, `deploy`.
