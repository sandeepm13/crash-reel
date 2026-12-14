# Contributing

Thanks for helping. Read [CLAUDE.md](CLAUDE.md) first: it is the rulebook (architecture, engineering rules, style, definition of done).

## Set up

```bash
npm install
cp .env.example .env
npm run deps          # local MongoDB + Redis, no containers
npm run seed          # optional: demo user and data
npm run dev
```

## Before you open a pull request

- `npm run lint`, `npm run typecheck` and `npm test` pass. `make e2e` passes if you touched the agent, ingest, worker, api or the dashboard flow.
- New settings are in `.env.example`, and docs are updated (README, `docs/`, or an ADR for a real decision).
- Tests come with the change: unit tests for logic, integration tests for every route. Never disable a test to make it pass.
- No TODO without a linked issue. No new dependency without saying why in the pull request.
- Never commit secrets. Never make the agent change anything on a server, and never send unredacted evidence to the AI.

## Workflow

Branch from `develop` (`feat/...`, `fix/...`), keep changes small and focused, use conventional commit messages (`feat(api): ...`).

## Adding a diagnosis rule

Rules are YAML files in `services/worker/rules/`. Follow [docs/rules.md](docs/rules.md): add the rule, add a fixture and a test, and keep the explanation in plain English for someone with no DevOps knowledge.
