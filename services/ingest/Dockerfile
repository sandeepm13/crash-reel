# syntax=docker/dockerfile:1
# Build from the repo root (ingest needs packages/shared):
#   docker build -f services/ingest/Dockerfile -t blackbox-ingest:dev .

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
    -w @blackbox/shared -w @blackbox/ingest

COPY packages/shared packages/shared
COPY services/ingest services/ingest
RUN npx tsc -b services/ingest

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

RUN npm ci --omit=dev --ignore-scripts -w @blackbox/ingest \
    && npm cache clean --force

COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/services/ingest/dist services/ingest/dist

# Late on purpose: a new commit changes GIT_SHA, and only layers after this line rebuild.
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA

USER node

# Settings (MONGODB_URI, REDIS_URL, ...) come at run time, never baked in.
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4100/healthz || exit 1

CMD ["node", "services/ingest/dist/main.js"]
