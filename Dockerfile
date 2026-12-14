# ─── Stage 1: build ───────────────────────────────────────────────────────────
# All dev tools, build artifacts, and heavy compilation live here.
# They never ship to the registry.
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Prisma generates its native client during the build and must resolve OpenSSL correctly.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

# Install deps first (layer cache: only re-runs when lockfile changes).
COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .

ARG NEXT_PUBLIC_PAID_OPEN=false
ARG NEXT_PUBLIC_GA_ID=
ARG NEXT_PUBLIC_GA_PAGEVIEW_MODE=automatic
ARG NEXT_PUBLIC_APP_URL=https://fixflags.com
ARG GIT_COMMIT_SHA=
ENV NEXT_PUBLIC_PAID_OPEN=$NEXT_PUBLIC_PAID_OPEN \
    NEXT_PUBLIC_GA_ID=$NEXT_PUBLIC_GA_ID \
    NEXT_PUBLIC_GA_PAGEVIEW_MODE=$NEXT_PUBLIC_GA_PAGEVIEW_MODE \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    GIT_COMMIT_SHA=$GIT_COMMIT_SHA \
    NODE_OPTIONS=--max-old-space-size=4096

RUN npx prisma generate \
  && BETTER_AUTH_SECRET="$(openssl rand -hex 32)" npm run build \
  && npm run worker:build

# Use one production dependency tree for Next.js, the worker and Prisma CLI.
# Standalone tracing can include development packages. Keep its application
# files while taking dependencies exclusively from the pruned tree.
RUN npm prune --omit=dev \
  && rm -rf .next/standalone/node_modules

# ─── Stage 2: runtime ─────────────────────────────────────────────────────────
# Chromium, standalone application output and the pruned production dependency
# tree, including Prisma CLI and its runtime peers.
FROM node:22-bookworm-slim

ARG GIT_COMMIT_SHA=
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NEXT_TELEMETRY_DISABLED=1 \
    PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
    FIXFLAGS_WORKER_USE_TINI=1 \
    GIT_COMMIT_SHA=$GIT_COMMIT_SHA \
    NODE_ENV=production

# Chromium and fonts for Playwright, OpenSSL for Prisma, and Tini for worker process reaping.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       chromium \
       fonts-liberation \
       ca-certificates \
       openssl \
       tini \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy the authoritative production dependency tree.
COPY --from=builder /app/node_modules ./node_modules

# Prisma schema + migrations (needed by `prisma migrate deploy` at startup).
COPY prisma ./prisma
COPY scripts/release-fixture ./scripts/release-fixture

# Next.js standalone application files, without a second node_modules tree.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

# Compiled worker.
COPY --from=builder /app/dist ./dist

# Runtime helpers. Railway injects configuration; local commands may load .env.local.
COPY --from=builder /app/scripts/db-run.mjs ./scripts/db-run.mjs
COPY --from=builder /app/scripts/runtime-start.mjs ./scripts/runtime-start.mjs
COPY --from=builder /app/scripts/runtime-artifacts.mjs ./scripts/runtime-artifacts.mjs
COPY --from=builder /app/lib/runtime/environment.mjs ./lib/runtime/environment.mjs
COPY --from=builder /app/lib/runtime/migration-coordination.mjs ./lib/runtime/migration-coordination.mjs
COPY --from=builder /app/lib/runtime/worker-health.mjs ./lib/runtime/worker-health.mjs
COPY --from=builder /app/lib/runtime/worker-browser.mjs ./lib/runtime/worker-browser.mjs
COPY --from=builder /app/lib/runtime/worker-supervisor.mjs ./lib/runtime/worker-supervisor.mjs
COPY --from=builder /app/lib/runtime/worker-wake.mjs ./lib/runtime/worker-wake.mjs
COPY --from=builder /app/package.json ./package.json

EXPOSE 8080
ENV PORT=8080
ENV HOSTNAME=0.0.0.0

# Run migrations then start the self-contained server without a shell wrapper.
CMD ["node", "scripts/runtime-start.mjs", "web"]
