# Ingest load test

`npm run load -w @blackbox/ingest` (ingest running, `npm run deps` up) sends realistic gzip
batches at 200 requests/second for 20 s, spread over 600 throwaway servers so the per-key
rate limit is not what is measured, then deletes the servers and their queued jobs.
Target from Prompt 5: p95 under 50 ms at 200 rps.

## Results (2026-12-14, Windows 11 laptop, everything on one machine)

Load generator, ingest, MongoDB 7 and Redis (Memurai 4.1, Redis 7.2 API) all ran on the same
laptop. Ingest ran from the production build (`node dist/main.js`, `LOG_LEVEL=warn`).

| Run                                             | rps | errors | p50   | p95            | p99    | server-side mean |
| ----------------------------------------------- | --- | ------ | ----- | -------------- | ------ | ---------------- |
| First version (3 Redis round trips per request) | 200 | 0      | 73 ms | 186 ms         | 298 ms | 70 ms            |
| API-key lookup + rate limit in one round trip   | 200 | 0      | 25 ms | 107 ms         | 266 ms | 29 ms            |
| Baseline: `GET /healthz` (no Redis, no Mongo)   | 200 | 0      | 13 ms | ~51 ms (p97.5) | 63 ms  | -                |

**The 50 ms p95 target is not met on this machine.** What we learned:

- A CPU profile under load shows ingest idle 83% of the time: it waits, it does not compute.
  Validation, gzip and JSON together are a few milliseconds.
- The time goes to sequential Redis round trips, each inflated by scheduling on a busy laptop.
  Merging the cache lookup and rate-limit counter into one `MULTI` halved the mean.
- Even an empty `/healthz` tails at ~51 ms here, so part of the tail is the machine, not ingest.

Next steps if a Linux run also misses the target: enable ioredis auto-pipelining, and run
2+ ingest replicas (it is stateless, so it scales horizontally). Re-measure on the EC2 VM.
