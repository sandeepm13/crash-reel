# services/ingest

The front door for agents (port 4100): check the key, validate, enqueue, reply 202. It never
writes to MongoDB, except in `src/enroll.ts` (enrollment happens once per server).

| Route                | Body             | Answer                                                                    |
| -------------------- | ---------------- | ------------------------------------------------------------------------- |
| `POST /v1/enroll`    | `EnrollRequest`  | `200 { serverId, apiKey }`; `401 invalid_token` if expired, used or wrong |
| `POST /v1/discovery` | `Discovery`      | `202`, job `discovery` on the `batches` queue                             |
| `POST /v1/ingest`    | `Batch`          | `202`, job `batch` on the `batches` queue                                 |
| `POST /v1/evidence`  | `EvidenceBundle` | `202`, job `evidence` (priority 1) on the `evidence` queue                |

- **Auth** (`src/auth.ts`): `X-API-Key` -> SHA-256 -> Redis cache (5 min; "not found" 1 min) ->
  MongoDB fallback with a constant-time compare. The cache read and the per-key rate-limit counter
  (30/min) share one Redis round trip.
- **Bodies** (`src/body.ts`): JSON only, optional `Content-Encoding: gzip`. 1 MB on the wire,
  5 MB unzipped; zlib stops at the limit, so zip bombs never fill memory.
- **Duplicates**: job ids are `<kind>-<serverId>-<epoch ms of sentAt>`, so a retried upload is
  a no-op. Completed jobs are kept an hour for this check.
- **Enrollment** is one atomic `findOneAndUpdate` (token hash matches, not expired -> set key
  hash, clear token), so a token works once. It also publishes a `status: online` live event.
- **Metrics**: `http_requests_total`, `http_request_duration_seconds`,
  `ingest_auth_failures_total{reason}`, `ingest_enqueue_failures_total{queue}`,
  `ingest_enrollments_total{result}`.

Tests (`test/ingest.test.ts`) run against a throwaway mongod and Redis that Vitest starts.
Load test: see [docs/ingest-load-test.md](../../docs/ingest-load-test.md).
