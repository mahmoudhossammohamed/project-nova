# syntax=docker/dockerfile:1.7
#
# PROJECT_NOVA video worker image.
#
#   docker build -f services/video-worker/Dockerfile -t nova-video-worker .      (context = repository root)
#
# Stages:  manifests -> build (tsc, dev deps) -> prod-deps (npm ci --omit=dev) -> runtime (+ FFmpeg).
# Only the three workspaces the worker needs are installed and compiled; the rest of the monorepo is
# excluded through `Dockerfile.dockerignore`.

ARG NODE_VERSION=22

# ── 1. package manifests only (keeps the dependency layers cacheable) ───────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS manifests
WORKDIR /src
COPY . .
RUN find . -type f ! -name package.json ! -name package-lock.json -delete \
 && find . -type d -empty -delete

# ── 2. build (TypeScript → dist) ────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
COPY --from=manifests /src ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --no-audit --no-fund \
      -w @nova/shared-contracts -w @nova/storage -w @nova/video-worker
COPY tsconfig.base.json ./
COPY packages/shared-contracts ./packages/shared-contracts
COPY packages/storage ./packages/storage
COPY services/video-worker ./services/video-worker
RUN npm run build -w @nova/shared-contracts -w @nova/storage -w @nova/video-worker

# ── 3. production dependencies only ─────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS prod-deps
WORKDIR /app
COPY --from=manifests /src ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
      -w @nova/shared-contracts -w @nova/storage -w @nova/video-worker \
 && npm cache clean --force

# ── 4. runtime ──────────────────────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime

# FFmpeg (libx264 + native AAC) for transcoding; tini reaps FFmpeg children and forwards signals.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg tini ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && ffmpeg -hide_banner -encoders 2>/dev/null | grep -q libx264

ENV NODE_ENV=production \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    FFPROBE_PATH=/usr/bin/ffprobe \
    WORKER_TMP_DIR=/work \
    WORKER_HEALTH_PORT=3100 \
    STORAGE_LOCAL_DIR=/data/media

WORKDIR /app
# Same layout as the repository so the npm workspace symlinks in node_modules keep resolving.
COPY --from=prod-deps --chown=root:root /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/packages/shared-contracts/package.json ./packages/shared-contracts/package.json
COPY --from=build /app/packages/shared-contracts/dist ./packages/shared-contracts/dist
COPY --from=build /app/packages/storage/package.json ./packages/storage/package.json
COPY --from=build /app/packages/storage/dist ./packages/storage/dist
COPY --from=build /app/services/video-worker/package.json ./services/video-worker/package.json
COPY --from=build /app/services/video-worker/dist ./services/video-worker/dist

# Scratch space for per-job work directories and the (optional) shared media volume of the local provider.
RUN mkdir -p /work /data/media && chown -R node:node /work /data

USER node
WORKDIR /app/services/video-worker
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.WORKER_HEALTH_PORT||3100)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# SIGTERM → the worker stops taking jobs, finishes/returns active ones (WORKER_SHUTDOWN_GRACE_SECONDS), exits.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main.js"]
