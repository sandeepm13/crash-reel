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

## Worker: reports, AI and alerts

- **Add or fix a diagnosis rule:** edit a file in `services/worker/rules/` (see
  [diagnosis-rules.md](diagnosis-rules.md)) and restart the worker. A broken rule prints
  `Invalid diagnosis rules:` with `file: field: problem` and the worker exits 1.
- **Incident without a report:** if no rule matched, an `explain` job is waiting or running. Look
  for `daily limit reached` in the worker log (the user used their `AI_DAILY_LIMIT_PER_USER`), for
  `ai disabled` (limit 0), or for failed jobs in the `explain` queue (`worker_jobs_total{queue="explain",status="failed"}`).
- **Real AI:** set `AI_MODE=real`, then run `ant auth login` or set `ANTHROPIC_API_KEY`. The worker logs
  `AI explainer: real` with the model and `fallbacks: default` at startup; every call logs its token counts.
- **Alert not arriving:** `worker_alerts_total{outcome="failed"}` and the log line `alert delivery failed`
  (the webhook URL is never logged). Discord and Slack URLs must be https on the official host. For email set
  `SMTP_HOST`. `rate_limited` means the user already got 10 alerts this hour.
- **Rotating `ALERTS_ENCRYPTION_KEY`:** stored channel targets are encrypted with the old key, so channels must
  be re-saved after a change. Worker and api must share the same key.

## API (`services/api`)

- Needs `JWT_SECRET`, `PUBLIC_URL` and `ALERTS_ENCRYPTION_KEY` (same as the worker's); the service
  exits with a clear message if one is missing.
- To sign someone out everywhere, change `JWT_SECRET` (every session cookie stops working).
- A user who forgot their password cannot reset it yet; delete the `users` document to let them sign up again.
- Rotating `ALERTS_ENCRYPTION_KEY` makes saved alert channels undecryptable: users must re-add them.
- Live updates: if the dashboard shows no live data, check that the worker publishes on
  `live:server:<id>` (`redis-cli psubscribe 'live:server:*'`) and that the browser's origin equals `PUBLIC_URL`.
