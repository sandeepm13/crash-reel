# ADR 0002: BullMQ queues between ingest and worker

Status: accepted

## Context

Agents send a batch every few seconds, and a crash sends a bundle that must never be lost. ingest has to answer fast (202) and must not depend on how fast MongoDB or the AI is at that moment.

## Decision

ingest validates and enqueues; only the worker writes to MongoDB. We use BullMQ on Redis, with four queues (`batches`, `evidence`, `explain`, `alerts`). Jobs get a deterministic id (server id plus `sentAt`), so a retried upload is stored once. The worker also records finished jobs in `processedJobs` for the same reason.

## Consequences

- A slow database or AI call backs up a queue instead of slowing agents or losing data; retries and back-off are built in.
- Redis becomes a required dependency, and queue depth is the first thing to watch (it is a Prometheus metric).
- Delivery is at-least-once, so every consumer must be idempotent. This is tested.
- Alternatives considered: writing straight to MongoDB from ingest (couples agent latency to the database), and Kafka or SQS (more to run and pay for than a single-server product needs).
