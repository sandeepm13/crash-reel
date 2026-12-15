# syntax=docker/dockerfile:1
# Build from the repo root (crashlab needs packages/shared):
#   docker build -f demo/crashlab/Dockerfile -t crashlab:prod .

# ---------- Stage 1: build (compile TypeScript; thrown away afterwards) ----------
FROM node:24-alpine AS build
WORKDIR /app

# Package lists first: this layer and the npm ci below stay cached
# until a dependency changes, not every time the code changes.
# npm checks the lock file against every workspace, so all package.json files are needed.
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY services/api/package.json services/api/
COPY services/ingest/package.json services/ingest/
COPY services/worker/package.json services/worker/
COPY demo/crashlab/package.json demo/crashlab/
COPY apps/web/package.json apps/web/

# Only crashlab, the shared package and the root build tools (TypeScript), not all services.
# --ignore-scripts skips install hooks such as husky (git hooks have no place in an image).
RUN npm ci --ignore-scripts --include-workspace-root \
    -w @blackbox/shared -w @blackbox/crashlab

# Source code last: it changes most often.
COPY packages/shared packages/shared
COPY demo/crashlab demo/crashlab
RUN npx tsc -b demo/crashlab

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

# Production dependencies only: no TypeScript, no test tools.
RUN npm ci --omit=dev --ignore-scripts -w @blackbox/crashlab \
    && npm cache clean --force

# Take only the compiled output from the build stage.
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/demo/crashlab/dist demo/crashlab/dist

# Late on purpose: a new commit changes GIT_SHA, and only layers after this line rebuild.
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA

# Never run as root: the node image ships a ready-made user called "node".
USER node

EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:5000/healthz || exit 1

CMD ["node", "demo/crashlab/dist/main.js"]
