# `@nova/video-worker`

BullMQ consumer that turns uploaded videos and stories into streamable assets: it validates the upload,
optionally trims it, extracts a thumbnail, encodes an adaptive **H.264/AAC** ladder with FFmpeg, packages it as
**HLS** (plus a progressive **MP4** fallback), uploads everything through [`@nova/storage`](../../packages/storage/README.md)
and reports back to the API.

> Deep dive (storage layout, signed URLs, CDN, scaling): [`docs/architecture/VIDEO_PIPELINE.md`](../../docs/architecture/VIDEO_PIPELINE.md).
> Queue / callback contract: [`docs/api/API_CONTRACT.md`](../../docs/api/API_CONTRACT.md) §3.14 and §5.

## Architecture

```
 Flutter app ──PUT (signed URL)──▶ storage ◀───────────────────────────────┐
      │                              ▲  videos/<id>/source.<ext>            │
      │ POST /videos/:id/complete    │                                      │ download / upload
      ▼                              │                                      │
   ┌─────┐  add job (process-video)  │        ┌───────────────────────────────────────────┐
   │ API │ ─────────────▶ Redis ─────┼──────▶ │ video-worker                              │
   │     │              (BullMQ)     │        │  concurrency N · pino logs · /health      │
   │     │ ◀── POST /internal/videos/:id/processing-progress | -result ── (x-internal-token)
   └─────┘                                    │  ┌─────────────── per job (temp dir) ───┐ │
                                              │  │ download → sniff → ffprobe → validate │ │
                                              │  │ → trim → thumbnail → ladder encode    │ │
                                              │  │ → HLS package → upload → report       │ │
                                              │  └───────────────────────────────────────┘ │
                                              └───────────────────────────────────────────┘
```

The API and the worker only share Redis, the storage backend (S3, or a shared volume for the `local`
provider) and the internal callbacks. The worker never talks to the database.

## Pipeline stages

| #   | Stage (`stage` in progress callbacks) | What happens                                                                                                                                                                                                                                          | Code                                     |
| --- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 1   | `download` (0–10 %)                   | `HEAD` + size check (zero-byte / oversize rejected before downloading), free-disk check, streamed download to the job's temp dir.                                                                                                                     | `pipeline/source.ts`, `work-dir.ts`      |
| 2   | `probe` (10–15 %)                     | Magic-byte sniff (rejects images, text/playlists/concat scripts, unknown bytes), `ffprobe` JSON (protocol whitelist `file`), validation, decode check of the first frames.                                                                            | `pipeline/sniff.ts`, `ffmpeg/probe.ts`   |
| 3   | `thumbnail` (15–20 %)                 | JPEG ≤ 720 px wide at `coverTimeMs` (else 10 % into the clip); a `customCoverKey` image is normalised instead (EXIF-rotated, ≤ 720 px, metadata stripped).                                                                                            | `pipeline/thumbnail.ts`                  |
| 4   | `transcode` (20–85 %)                 | One FFmpeg run per rung (sequential): trim applied while re-encoding, rotation/SAR respected, never upscaled, fps ≤ 30, H.264 High / yuv420p, AAC stereo 48 kHz (or no audio track), `+faststart`. Every output is re-probed (duration sanity check). | `pipeline/ladder.ts`, `transcode.ts`     |
| 5   | `package` (85–90 %)                   | Stream-copy into HLS VOD (4 s independent MPEG-TS segments) per rendition, then `master.m3u8` with `BANDWIDTH`, `AVERAGE-BANDWIDTH`, `RESOLUTION`, `FRAME-RATE` and `CODECS` taken from the _encoded_ streams.                                        | `pipeline/hls.ts`                        |
| 6   | `upload` (90–99 %)                    | 4 parallel uploads with the right `Content-Type` and `Cache-Control`; totals (`sizeBytes`, duration, width, height) are computed from the produced files.                                                                                             | `pipeline/upload.ts`, `process-video.ts` |
| 7   | report                                | `POST …/processing-result` (`READY` or `FAILED`).                                                                                                                                                                                                     | `jobs.ts`, `api-client.ts`               |

Stories (`process-story`): `IMAGE` → decode with sharp, apply EXIF orientation, strip all metadata, fit inside
1080×1920 (never enlarged), JPEG q85 (WebP if the image has transparency) + a ≤ 360×640 JPEG thumbnail; `VIDEO`
→ ≤ 60 s, single ≤ 720p H.264/AAC `+faststart` MP4 + thumbnail. Callback: `/internal/stories/:id/processing-result`.

### Output layout (`storageKeys` from `@nova/shared-contracts`)

```
videos/<id>/hls/master.m3u8                  Cache-Control: public, max-age=30
videos/<id>/hls/<rung>/index.m3u8            Cache-Control: public, max-age=30
videos/<id>/hls/<rung>/seg_00000.ts …        Cache-Control: public, max-age=31536000, immutable
videos/<id>/mp4/<rung>.mp4                   (best rung ≤ 720p) immutable
videos/<id>/thumb.jpg                        public, max-age=86400
```

### Ladder rationale

Rungs are keyed on the **short side** so portrait and landscape get the same quality (a 1080×1920 phone clip is
"1080p"). Standard rungs are 360p / 720p / 1080p; a rung is only produced when the source short side is at least that
large (**never upscaled**). A source slightly above a rung (more than 15 % taller, up to 1080) gets an extra
native-resolution rung; a source below 360p gets a single rung at its own size, so there is always at least one
rendition. 4K sources are capped at 1080p. Dimensions are even (H.264 requirement).

| Rung  | CRF | maxrate | audio | Typical use                               |
| ----- | --- | ------- | ----- | ----------------------------------------- |
| 360p  | 26  | 900 k   | 96 k  | cellular / low-end devices, first segment |
| 720p  | 24  | 2800 k  | 128 k | default, also the MP4 fallback            |
| 1080p | 23  | 5500 k  | 128 k | Wi-Fi, large screens                      |

Constrained CRF (`-crf` + `-maxrate`/`-bufsize`) keeps simple content small while bounding the peak bitrate that ends up
in `BANDWIDTH`. The keyframe interval is 2 s (`-force_key_frames`, `-sc_threshold 0`), so every 4 s HLS segment starts
on an IDR frame and can be switched between renditions independently.

## Failure semantics

| Situation                                                                                                                         | Worker behaviour                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permanent: empty/oversize file, not a video, no video stream, corrupt, unsupported codec, too short/long, bad trim, invalid image | Partial outputs removed → `processing-result` `{status: FAILED, error: <human readable>}` → job **completes** (no retries).                                                                              |
| Transient: storage/network error, missing source object, FFmpeg crash/OOM/timeout, callback delivery failure                      | Job throws → BullMQ retries (`DEFAULT_JOB_OPTIONS`: 3 attempts, exponential back-off). On the **final** attempt outputs are removed and `FAILED` with a generic message is reported, then the job fails. |
| Worker shutdown (SIGTERM) while a job runs                                                                                        | After the grace period the job is aborted, FFmpeg is killed, the job goes back to the queue **without consuming an attempt**; nothing is reported.                                                       |
| API answers 404/410 to the result                                                                                                 | The video/story was deleted meanwhile → outputs removed, job completes.                                                                                                                                  |

`FailureReason` codes (logged and in the job return value, not sent to clients): `SOURCE_EMPTY`, `SOURCE_TOO_LARGE`,
`UNSUPPORTED_FORMAT`, `NOT_A_VIDEO`, `NO_VIDEO_STREAM`, `CORRUPT_MEDIA`, `UNSUPPORTED_CODEC`, `DURATION_UNKNOWN`,
`TOO_SHORT`, `TOO_LONG`, `INVALID_DIMENSIONS`, `INVALID_TRIM`, `INVALID_IMAGE`.

Security: external binaries are only started with `spawn` and argument arrays (no shell); file names inside the temp
dir are generated by the worker; ffprobe/FFmpeg run with `-protocol_whitelist file`; the input type is checked by magic
bytes before FFmpeg sees it; a private temp dir per job is always removed (`finally`) and stale ones are purged at boot;
the internal token is redacted from logs.

## Configuration

Validated at boot (`src/config.ts`); a bad configuration prints every problem and exits with code 78.
Storage variables are those of [`@nova/storage`](../../packages/storage/README.md#environment-variables).

| Variable                                                                                                  | Default                       | Description                                                                                |
| --------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------ |
| `REDIS_URL`                                                                                               | – (required)                  | BullMQ connection (`redis://` / `rediss://`)                                               |
| `QUEUE_PREFIX`                                                                                            | `bull`                        | BullMQ key prefix; must equal the producer's                                               |
| `WORKER_CONCURRENCY` / `WORKER_STORY_CONCURRENCY`                                                         | `1` / `1`                     | Parallel video / story jobs (each video job runs FFmpeg; mind CPU and RAM)                 |
| `FFMPEG_PATH` / `FFPROBE_PATH`                                                                            | `ffmpeg` / `ffprobe`          | Binaries                                                                                   |
| `FFMPEG_PRESET`                                                                                           | `veryfast`                    | x264 preset (`ultrafast` … `veryslow`)                                                     |
| `FFMPEG_THREADS`                                                                                          | `0` (auto)                    | `-threads` per FFmpeg process                                                              |
| `FFMPEG_TIMEOUT_SECONDS`                                                                                  | `1800`                        | Kill an FFmpeg run after this long (transient failure)                                     |
| `API_INTERNAL_URL`                                                                                        | `http://localhost:3000` (dev) | Base URL of the API; required in production                                                |
| `INTERNAL_API_TOKEN`                                                                                      | – (required)                  | Sent as `x-internal-token`; in production ≥ 32 chars and not a placeholder                 |
| `API_CALLBACK_TIMEOUT_MS` / `_RETRIES` / `_RETRY_BASE_MS`                                                 | `10000` / `4` / `500`         | Callback HTTP timeout, retries and exponential back-off base                               |
| `PROGRESS_THROTTLE_MS`                                                                                    | `2000`                        | Minimum interval between progress callbacks                                                |
| `UPLOAD_MAX_VIDEO_SECONDS`                                                                                | `180`                         | Maximum (trimmed) clip length                                                              |
| `UPLOAD_MAX_VIDEO_MB` / `UPLOAD_MAX_IMAGE_MB`                                                             | `300` / `10`                  | Maximum source size                                                                        |
| `WORKER_TMP_DIR`                                                                                          | `<os tmp>/nova-worker`        | Parent of the per-job work dirs (needs roughly 3× the source size free per concurrent job) |
| `WORKER_HEALTH_PORT` / `WORKER_HEALTH_HOST`                                                               | `3100` / `0.0.0.0`            | Health server (`GET /health`, `GET /health/live`)                                          |
| `WORKER_SHUTDOWN_GRACE_SECONDS`                                                                           | `60`                          | How long to wait for active jobs after SIGTERM before aborting them                        |
| `LOG_LEVEL`                                                                                               | `info`                        | pino level                                                                                 |
| `STORAGE_PROVIDER`, `STORAGE_LOCAL_DIR`, `S3_*`, `CDN_BASE_URL`, `API_PUBLIC_URL`, `MEDIA_SIGNING_SECRET` | see storage README            | Must point at the same storage as the API                                                  |

`GET /health` returns `200 {"status":"ok","redis":"ok","ffmpeg":"ok"}` (Redis `PING` + `ffmpeg -version`/`ffprobe -version`),
`503` otherwise or while shutting down; `/health/live` is a plain liveness probe.

## Run it

```bash
# infrastructure (Redis) – from the repo root
docker compose up -d redis

# worker on the host (needs ffmpeg/ffprobe on PATH; shares ./.data/storage with the API in dev)
npm run build -w @nova/shared-contracts -w @nova/storage
REDIS_URL=redis://localhost:6379/0 INTERNAL_API_TOKEN=dev-only-internal-token-change-me-0123456789 \
  npm run dev -w @nova/video-worker

# or as a container (build context = repo root; compose profile `app` does this for you)
docker build -f services/video-worker/Dockerfile -t nova-video-worker .
```

The image (`node:22-bookworm-slim` + Debian FFmpeg) is multi-stage, installs only production dependencies, runs as the
non-root `node` user under `tini`, and has a `HEALTHCHECK` on `/health`. Give it a `stop_grace_period` larger than
`WORKER_SHUTDOWN_GRACE_SECONDS` (60 s by default) so running jobs can finish on deploys.

### Process a file locally (no Redis, API or S3)

```bash
npm run process:file -w @nova/video-worker --silent -- ./clip.mp4 --out ./out
npm run process:file -w @nova/video-worker --silent -- ./clip.mov --trim-start 1500 --trim-end 9000 --cover-time 4000 --preset fast
```

Runs exactly the production pipeline against a local storage directory, prints the `VideoProcessingResult` JSON and the
output tree (`out/videos/<id>/hls/…`, `mp4/…`, `thumb.jpg`). Serve `out/` with any static server to try the HLS in a player.
Options: `--out --trim-start --trim-end --cover-time --cover <image> --max-seconds --max-mb --preset --ffmpeg --ffprobe --quiet`.

## Tests

```bash
npm test -w @nova/video-worker        # ~25 s; needs ffmpeg/ffprobe and Redis (db 3) on localhost
```

`TEST_REDIS_URL` overrides `redis://localhost:6379/3`; `FFMPEG_PATH`/`FFPROBE_PATH` override the binaries. Fixtures are
generated with `ffmpeg -f lavfi` into the git-ignored `tmp/fixtures` (nothing binary is committed). Coverage:

- unit: ladder planning, trim/cover resolution, probe parsing, validation, magic-byte sniffing, command construction
  (no shell; hostile file names stay single arguments), `runProcess` (timeout/abort), config validation, progress throttling,
  API client (headers, retries, idempotency), work dirs, health endpoint;
- real FFmpeg pipeline: portrait 1080×1920 + audio, landscape multi-segment HLS, tiny 160×90 (no upscale), no-audio,
  rotated, WebM/VP9, trim, custom cover, stale-output replacement, and the failure classes (garbage, corrupt header,
  truncated MP4, image, audio-only, too long/large, bad trim, zero-byte) — all asserted with `ffprobe` on the real outputs;
- stories: EXIF orientation/metadata stripping, oversize, alpha → WebP, video, limits;
- end-to-end: BullMQ producer → worker → local storage → in-process API (auth header, payload shape, progress-then-result,
  transient retry, `FAILED` on permanent and on the final attempt, callback outage, 404/410, graceful shutdown re-queue).

## Known limitations

HEIC/HEIF story images are rejected (convert on the client); HDR sources are encoded without tone-mapping; HLS uses
MPEG-TS segments (fMP4/CMAF is a possible follow-up); each rung is a separate FFmpeg run (simple and memory-friendly,
at the cost of decoding the source several times); trimmed re-encodes are frame-accurate but not lossless.
