# syntax=docker/dockerfile:1
# Build from the repo root (web needs packages/shared):
#   docker build -f apps/web/Dockerfile -t blackbox-web:dev .
#
# Unlike the other services, some web settings are fixed when the image is BUILT, not when it runs:
# Next.js copies NEXT_PUBLIC_* values into the JavaScript sent to the browser, and writes the
# /api rewrite (API_ORIGIN) into its server config during `next build`. Pass them with --build-arg.

# ---------- Stage 1: build ----------
FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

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
    -w @blackbox/shared -w @blackbox/web

COPY packages/shared packages/shared
COPY apps/web apps/web

# The web app imports the compiled @blackbox/shared, so build it first.
RUN npx tsc -b packages/shared

# Build-time settings. A RUN step sees every ARG declared above it as an environment variable,
# so `next build` reads these. Defaults suit the local docker compose stack.
#   API_ORIGIN: where the Next.js server forwards /api (the api container's name on the network).
#   NEXT_PUBLIC_API_URL: where the BROWSER opens the live Socket.IO connection (your machine).
ARG API_ORIGIN=http://api:4000
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_APP_NAME=Blackbox
ARG NEXT_PUBLIC_GITHUB_URL=
RUN npm run build -w @blackbox/web

# ---------- Stage 2: runtime ----------
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    # Docker sets HOSTNAME to the container id; the Next.js server would listen only on that.
    # 0.0.0.0 means "every network interface", so -p and other containers can reach it.
    HOSTNAME=0.0.0.0

# Standalone output: server.js plus only the node_modules files it needs (no npm ci here).
# Static assets and public/ are not included by Next.js, so they are copied next to it.
# Owned by "node" because the server writes its cache under .next/ at run time.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public

ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA

USER node

EXPOSE 3000
# The web app has no /healthz route yet, so the check asks for the landing page.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ > /dev/null || exit 1

CMD ["node", "apps/web/server.js"]
