# syntax=docker/dockerfile:1
# Build from the repo root (worker needs packages/shared):
#   docker build -f services/worker/Dockerfile -t blackbox-worker:dev .

# ---------- Stage 1: build (compile TypeScript; thrown away afterwards) ----------
FROM node:24-alpine AS build
WORKDIR /app

# Package lists first, so npm ci stays cached until a dependency changes.
# npm checks the lock file against every workspace, so all package.json files are needed.
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY services/api/package.json services/api/
COPY services/ingest/package.json services/ingest/
COPY services/worker/package.json services/worker/
COPY demo/crashlab/package.json demo/crashlab/
COPY apps/web/package.json apps/web/

RUN npm ci --ignore-scripts --include-workspace-root \
    -w @blackbox/shared -w @blackbox/worker

COPY packages/shared packages/shared
COPY services/worker services/worker
RUN npx tsc -b services/worker

# ---------- Stage 2: runtime (the image we ship) ----------
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/api/package.json services/api/
COPY services/ingest/package.json services/ingest/
COPY services/worker/package.json services/worker/
COPY demo/crashlab/package.json demo/crashlab/
COPY apps/web/package.json apps/web/

RUN npm ci --omit=dev --ignore-scripts -w @blackbox/worker \
    && npm cache clean --force

COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/services/worker/dist services/worker/dist
# The worker reads its diagnosis rules (YAML) at startup from services/worker/rules,
# next to dist/. They are data, not code, so they come straight from the build context.
COPY services/worker/rules services/worker/rules

# Late on purpose: a new commit changes GIT_SHA, and only layers after this line rebuild.
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA

USER node

# The worker serves no API: this port only has /healthz, /readyz, /version and /metrics.
EXPOSE 9464
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:9464/healthz || exit 1

CMD ["node", "services/worker/dist/main.js"]
