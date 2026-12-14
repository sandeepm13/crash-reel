# Thin wrapper: npm scripts are the source of truth (works without make on Windows).
.PHONY: deps lint typecheck test
deps:
	npm run deps
lint:
	npm run lint
typecheck:
	npm run typecheck
test:
	npm test
# dev, e2e and seed arrive with the services that need them.
