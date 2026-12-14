# ADR 0004: the agent never uses the Docker socket

Status: accepted

## Context

The agent runs on users' servers, often as root, and must see which containers exist and how they died. Access to `/var/run/docker.sock` is effectively root on the host, and a mounted socket lets any code in the agent start containers or read their environment.

## Decision

The agent only reads. It never talks to the Docker socket and never changes anything on the server. Container information comes from read-only sources: containers are found from journald entries (Docker's journald log driver), units from `systemctl` and `journalctl`, resources from `/proc` and `/sys`, and disk use by sizing folders such as `/var/lib/docker/containers`. Anything the agent cannot see read-only is reported as "not available", not worked around.

## Consequences

- A compromised or buggy agent cannot start, stop or inspect containers, and users can audit it quickly.
- Container details are thinner than the Docker API would give (no inspect output, no live stats).
- Output the agent collects is stripped of secrets before it leaves the server, and the AI only ever sees redacted evidence.
