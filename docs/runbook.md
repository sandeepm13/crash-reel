# Runbook

## Local development

- `npm run deps` starts MongoDB 7 (`mongod` from the mongodb-memory-server cache) and Redis
  (`redis-server`, or Memurai on Windows from `.tools/`) as detached processes. PIDs are in
  `.data/pids.json`, logs in `.data/logs/`. `npm run deps:stop` stops them.
- Every service fails fast: a missing or invalid variable prints `[service] Invalid configuration`
  with the variable name and exits 1. Compare your `.env` with `.env.example`.
- `/readyz` returns 503 with `{"checks": {"mongo": "unavailable"}}` when a dependency is down;
  `/healthz` stays 200 because the process itself is alive.
- On SIGTERM or Ctrl+C a service logs `shutdown started`, closes HTTP, Redis and MongoDB in that
  order, logs `shutdown complete` and exits 0 (exit 1 if that takes over 25 s).
