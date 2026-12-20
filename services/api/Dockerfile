# syntax=docker/dockerfile:1.7
#
# PROJECT_NOVA API image.   Build context = repository root (npm workspaces):
#
#   docker build -f services/api/Dockerfile --target runtime -t nova-api .
#   docker build -f services/api/Dockerfile --target migrate -t nova-api-migrate .
#
# Targets:  migrate  – one-shot `prisma migrate deploy` (prisma CLI only, no application code)
#           runtime  – the API (non-root, production dependencies only, HEALTHCHECK)

ARG NODE_VERSION=22

# ── 1. package manifests only (keeps the dependency layers cacheable) ───────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS manifests
WORKDIR /src
COPY . .
RUN find . -type f ! -name package.json ! -name package-lock.json -delete \
 && find . -type d -empty -delete

# ── 2. build (prisma generate + tsc) ────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=manifests /src ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --no-audit --no-fund \
      -w @nova/shared-contracts -w @nova/storage -w @nova/api
COPY tsconfig.base.json ./
COPY packages/shared-contracts ./packages/shared-contracts
COPY packages/storage ./packages/storage
COPY services/api ./services/api
RUN npm run build -w @nova/shared-contracts -w @nova/storage -w @nova/api

# ── 3. production dependencies only ─────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS prod-deps
WORKDIR /app
COPY --from=manifests /src ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
      -w @nova/shared-contracts -w @nova/storage -w @nova/api

# ── target: migrate ─────────────────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS migrate
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Only the Prisma CLI and dotenv (imported by prisma.config.ts); versions follow services/api/package.json.
COPY --from=manifests /src/services/api/package.json /tmp/api-package.json
RUN --mount=type=cache,target=/root/.npm \
    npm init -y >/dev/null \
 && npm install --no-save --no-audit --no-fund \
      "prisma@$(node -p "require('/tmp/api-package.json').devDependencies.prisma")" \
      "dotenv@$(node -p "require('/tmp/api-package.json').dependencies.dotenv")" \
 && rm /tmp/api-package.json
COPY services/api/prisma ./prisma
COPY services/api/prisma.config.ts ./prisma.config.ts
RUN chown -R node:node /app
USER node
ENV NODE_ENV=production
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["npx", "prisma", "migrate", "deploy"]

# ── target: runtime ─────────────────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=3000 \
    STORAGE_LOCAL_DIR=/data/media
WORKDIR /app
# Same layout as the repository so the npm workspace symlinks in node_modules keep resolving.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/packages/shared-contracts/package.json ./packages/shared-contracts/package.json
COPY --from=build /app/packages/shared-contracts/dist ./packages/shared-contracts/dist
COPY --from=build /app/packages/storage/package.json ./packages/storage/package.json
COPY --from=build /app/packages/storage/dist ./packages/storage/dist
COPY --from=build /app/services/api/package.json ./services/api/package.json
COPY --from=build /app/services/api/dist ./services/api/dist
RUN mkdir -p /data/media && chown -R node:node /data
USER node
WORKDIR /app/services/api
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main.js"]
