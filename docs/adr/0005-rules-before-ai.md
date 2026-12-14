# ADR 0005: diagnosis rules first, the AI only for what they miss

Status: accepted

## Context

Most real crashes are a short list of known causes (out of memory, disk full, port in use, missing setting, expired certificate). Asking a language model about every incident is slower, costs money, can be wrong, and sends server data to a third party.

## Decision

The worker runs YAML rules (`services/worker/rules/`) against the evidence first. A match produces the report immediately, with the evidence lines that triggered it and copyable commands, and nothing leaves the user's infrastructure. Only unmatched incidents go to the `explain` queue, where the AI gets redacted evidence, must answer in the report schema, and is limited per user per day. Reports say which path produced them (`source: rule | ai`).

## Consequences

- Common failures get an instant, deterministic, testable answer, and AI spend stays low.
- Every rule needs a fixture test, and rules can be added without code changes (see `docs/rules.md`).
- The marketing copy must stay honest: data is stored on the user's own infrastructure, but unmatched incidents are sent, redacted, to an AI service.
