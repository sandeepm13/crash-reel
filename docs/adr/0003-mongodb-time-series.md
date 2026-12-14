# ADR 0003: MongoDB time-series collections for metrics and processes

Status: accepted

## Context

Every server writes a metric point and a process snapshot every 5 seconds, and the dashboard reads recent ranges. Data older than seven days has no value.

## Decision

`metrics` and `processes` are MongoDB time-series collections (`timeField: t`, `metaField: meta`, seconds granularity) with `expireAfterSeconds` set to seven days. Logs stay in a normal collection with a TTL index, because time-series collections cannot have a text index and log search needs one.

## Consequences

- Compact storage, fast range queries and automatic expiry with no cleanup job.
- One database for everything, which keeps self-hosting simple (and works on Atlas).
- Time-series collections must be created explicitly, so `setupDatabase` does it and the worker runs it at start-up.
- Individual points cannot be updated, which is fine for append-only telemetry.
