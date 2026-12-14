# Thin wrapper: npm scripts are the source of truth, so Windows users without make can run
# `npm run <target>` directly. MongoDB and Redis run as local processes (no containers).
.PHONY: deps deps-stop dev build lint typecheck test e2e seed format agent-setup

deps:
	npm run deps
deps-stop:
	npm run deps:stop
dev:
	npm run dev
build:
	npm run build
lint:
	npm run lint
typecheck:
	npm run typecheck
test:
	npm test
format:
	npm run format
agent-setup:
	npm run agent:setup
e2e:
	npm run e2e:full
seed:
	npm run seed
