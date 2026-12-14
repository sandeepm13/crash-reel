# ADR 0001: npm-workspaces monorepo

Status: accepted. One repo so Zod schemas in `packages/shared` are the single contract between
agent-facing ingest, worker and api. npm scripts are the source of truth; the Makefile only wraps
them so Windows contributors without `make` are not blocked.
