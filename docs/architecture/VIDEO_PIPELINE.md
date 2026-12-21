# Video pipeline

How an uploaded video becomes something every client can stream: storage layout, the signed-URL model, what the
worker produces, how HLS is served (with or without a CDN), how to swap storage providers, and how to scale the worker.

Related: [`services/video-worker/README.md`](../../services/video-worker/README.md) (pipeline internals, configuration),
[`packages/storage/README.md`](../../packages/storage/README.md) (providers), [`API_CONTRACT.md`](../api/API_CONTRACT.md) §3.4, §3.14, §5.

## 1. End-to-end flow

```
1  Client  → API   POST /uploads/videos            reserve a videoId, get a signed PUT URL (key videos/<id>/source.<ext>)
2  Client  → Store PUT <signed URL>                direct upload; the API never proxies the bytes (local provider: API endpoint verifies the token)
3  Client  → API   POST /uploads/videos/:id/complete   API HEADs/sniffs the object, marks the video PROCESSING, enqueues `process-video`
4  Worker  ← Redis job { videoId, sourceKey, trim*, coverTimeMs, customCoverKey }
5  Worker  → Store download source → validate → trim → thumbnail → encode ladder → HLS + MP4 → upload outputs
6  Worker  → API   POST /internal/videos/:id/processing-progress   (throttled, best effort)
7  Worker  → API   POST /internal/videos/:id/processing-result     READY + keys/sizes, or FAILED + error
8  API     → Client video becomes visible (feed, profile); playback URLs are minted per request
```

### 1.1 Processing state machine

```
PENDING_UPLOAD ──complete──▶ UPLOADED ──job accepted──▶ QUEUED ──first progress──▶ PROCESSING ──▶ READY
      ("uploading")        (object HEAD-verified)  (processingQueuedAt)     (processingStartedAt)  (processingCompletedAt)
                                                                                  │
                                         FAILED ◀── infra error after all retries ┤  (owner may call upload-complete again → UPLOADED)
                                         REJECTED ◀── media unusable (corrupt, unsupported, too long) – terminal, 409 on retry
```

- Upload acceptance is separate from processing: `upload-complete` only verifies the object and enqueues; if Redis is
  down it answers `503 SERVICE_UNAVAILABLE` and the video stays `UPLOADED` (the call is idempotent and can be retried).
- Every transition is a conditional `updateMany` on the expected source state, so duplicated / out-of-order worker
  callbacks are harmless (`VideoProcessingService`, unit-tested in `video-processing.service.spec.ts`).
- The worker sends `rejected: true` + a machine `failureReason` (e.g. `INVALID_MEDIA`, `UNSUPPORTED_CODEC`) for bad input.
- Only `READY` (+ `publishedAt`) videos are ever served in feeds; an unprocessed video is never shown as published.
  `publishRequested` makes it auto-publish when it reaches `READY`.
- `close-stale-processing` fails videos stuck in `UPLOADED`/`QUEUED`/`PROCESSING` so the owner can retry.
- The three timestamps give queue wait (`processingStartedAt − processingQueuedAt`) and processing time
  (`processingCompletedAt − processingStartedAt`) per video; `upload_completed` is emitted to `analytics_events` on READY.

## 2. Storage layout

All keys are built with `storageKeys` (`@nova/shared-contracts`); nothing else writes under `videos/<id>/`.

```
videos/<id>/source.<ext>                  original upload (never deleted by the worker; lifecycle/retention is up to the API or a bucket rule)
videos/<id>/cover.<ext>                   optional user-supplied cover (never touched by the worker)
videos/<id>/thumb.jpg                     JPEG ≤ 720 px wide
videos/<id>/hls/master.m3u8               multivariant playlist (entry point for players)
videos/<id>/hls/<rung>/index.m3u8         media playlist, VOD, 4 s segments
videos/<id>/hls/<rung>/seg_00000.ts …     MPEG-TS segments, each starts with an IDR frame
videos/<id>/mp4/<rung>.mp4                progressive fallback (best rung ≤ 720p, +faststart)
stories/<storyId>/media.<jpg|webp|mp4>    processed story + thumb.jpg
```

`<rung>` is `360p`, `720p`, `1080p`, an extra native rung such as `540p`, or `<short side>p` for tiny sources. Because
renditions are keyed on the short side, portrait and landscape clips use the same names; `width`/`height` of each
rendition in the result say which orientation it is.

Content types and caching are set by the worker at upload time:

| Object      | `Content-Type`                  | `Cache-Control`                       | Why                                                                               |
| ----------- | ------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------- |
| `*.m3u8`    | `application/vnd.apple.mpegurl` | `public, max-age=30`                  | Playlists may be replaced on reprocessing; short TTL keeps that cheap to roll out |
| `seg_*.ts`  | `video/mp2t`                    | `public, max-age=31536000, immutable` | Content never changes for a given key                                             |
| `mp4/*.mp4` | `video/mp4`                     | immutable                             | idem                                                                              |
| `thumb.jpg` | `image/jpeg`                    | `public, max-age=86400`               | One day; replaced when the cover changes                                          |

Private prefixes (`chat/`, `verification/`) are never exposed through public/CDN URLs (`isPrivateKey`).

## 3. Encoding profile

- H.264 High (`libx264`, `yuv420p`, `-preset` configurable, default `veryfast`), AAC-LC stereo 48 kHz (or no audio track
  if the source has none), `+faststart` on MP4s, max 30 fps (50/60 fps sources are halved), constant 2 s keyframe interval
  (`-g`, `-keyint_min`, `-sc_threshold 0`, forced keyframes) so 4 s segments are IDR-aligned and independently decodable
  (`#EXT-X-INDEPENDENT-SEGMENTS`).
- Rotation metadata and anamorphic SAR are applied; metadata/chapters of the source are dropped.
- The master playlist lists variants in ascending bandwidth with `BANDWIDTH` (peak segment bitrate), `AVERAGE-BANDWIDTH`,
  `RESOLUTION`, `FRAME-RATE`, and `CODECS` computed from the encoded rendition (`avc1.<profile><constraints><level>` +
  `mp4a.40.2`). All URIs are **relative** (`720p/index.m3u8`, `seg_00000.ts`), so the whole `hls/` directory can be moved
  or served from any origin.
- Per-rung budgets (CRF / maxrate): 360p 26 / 900 k, 720p 24 / 2.8 M, 1080p 23 / 5.5 M. Tune them in
  `src/pipeline/ladder.ts`; the unit tests pin the ordering invariants (higher rung ⇒ higher budget).

## 4. Signed-URL model

The API is the only component that decides _who_ may read or write; storage only checks signatures.

| Purpose          | S3 provider                                                          | Local provider (dev / single node)                                                          |
| ---------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Upload           | Presigned `PUT` binding `Content-Type` and `Content-Length` (15 min) | `PUT /api/v1/storage/local/<key>?exp&max&sig` – HMAC binds method, key, type, max size, exp |
| Read an object   | Public/CDN URL for public keys, presigned `GET` for private ones     | `GET /api/v1/media/<key>?exp&sig`                                                           |
| Read an HLS tree | Public/CDN URL (see below)                                           | `GET /api/v1/media/<masterKey>?exp&prefix=videos/<id>/&sig` – one token covers the tree     |

Local-provider details (token format, constant-time verification, traversal protection, rewriting relative playlist
URIs with `appendQueryToPlaylist`) are in the storage README. Tokens are short-lived (minutes to a few hours) and are
minted per request after the API's visibility checks; they are never stored.

### Playback for restricted videos on the local adapter

`GET /media/videos/<id>/(hls|mp4)/…` without a token is only served while the video is public (visibility `PUBLIC`,
published, not moderated, author not private); otherwise it answers `403` and the prefix-signed URL from the API is
required. The check is cached for 5 s, so a visibility change applies within seconds.

### Playback for restricted videos on S3

A presigned URL covers exactly one object, but HLS needs a master playlist, media playlists and many segments with
relative URIs, so `createPrefixReadUrl` cannot sign a prefix on plain S3. Options, in order of preference:

1. **Public videos** (the default product case): the `videos/` and `stories/` prefixes are public-read (bucket policy or
   CDN origin access); the API just returns `{CDN_BASE_URL}/videos/<id>/hls/master.m3u8`. Visibility rules are enforced
   at the API by only returning URLs for videos the viewer may see; ids are random UUIDs.
2. **Restricted videos with a CDN**: CloudFront (or equivalent) signed cookies/URLs with a path policy
   `videos/<id>/*`. The API issues the cookie together with the playlist URL.
3. **Restricted videos without a CDN**: serve through the API's media endpoint (`/api/v1/media/…`) with a prefix token,
   i.e. keep using the local-style token protocol in front of the S3 provider (the controller streams from `getStream`
   with Range support).

## 5. CDN notes

- Point `CDN_BASE_URL` at the CDN host that fronts the bucket (path-mapped 1:1 to keys); `getPublicUrl(key)` then returns
  `{CDN_BASE_URL}/<key>` and the API needs no further change. Origin: bucket (S3 origin or custom origin for SeaweedFS/MinIO).
- Cache segments and MP4s for a year (they are immutable); keep playlists at 30 s or less. Enable range requests and
  `Accept-Ranges` pass-through for the MP4 fallback; compress nothing (media types are already compressed).
- CORS: allow `GET`, `HEAD`, `Range` and expose `Content-Length`, `Content-Range`, `Accept-Ranges` for web players.
- **Reprocessing / replacing a video**: the worker deletes `videos/<id>/hls/`, `mp4/` and `thumb.jpg` before writing
  new outputs, and segment names are positional (`seg_00000.ts`), so a CDN that still has the old segments cached for a
  year would mix old and new content. Either (a) invalidate `videos/<id>/*` on reprocessing (cheap, rare), or (b) make
  reprocessing write to a new video id/version prefix. Fresh uploads never hit this.
- Thumbnails change only when the creator changes the cover; invalidate `thumb.jpg` in that case or version the URL.

## 6. Swapping providers or the CDN

Everything goes through `StorageProvider`; the worker and the API contain no provider-specific code.

| Change                             | What to do                                                                                                                                                                                                                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local → S3 / S3-compatible         | `STORAGE_PROVIDER=s3`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`, plus `S3_ENDPOINT` + `S3_FORCE_PATH_STYLE=true` for SeaweedFS/MinIO/R2 – on **both** API and worker. Copy existing objects with any S3 sync tool (`rclone sync <dir> :s3:bucket`); keys are identical. |
| Add or change a CDN                | Set/modify `CDN_BASE_URL`; no data migration. Purge on reprocessing as above.                                                                                                                                                                                                                       |
| New backend (GCS native, Azure, …) | Implement `StorageProvider` (`packages/storage/src/types.ts`), add a `StorageConfig` variant and a branch in `createStorageProvider` / `storageConfigFromEnv`. Reuse `assertStorageKey` and the contract tests' helpers.                                                                            |
| Production safety                  | `STORAGE_PROVIDER=local` is refused when `NODE_ENV=production` unless `STORAGE_ALLOW_LOCAL_IN_PRODUCTION=true` (single-node installs only).                                                                                                                                                         |

## 7. Operating and scaling the worker

- **Unit of work**: one FFmpeg process per rung per job, sequential. A 60 s 1080p clip with the `veryfast` preset takes
  roughly 0.5–1× realtime per core for the whole ladder; budget accordingly (the repo's test suite encodes tiny clips with
  `ultrafast`).
- **Concurrency**: `WORKER_CONCURRENCY` jobs per process (default 1). FFmpeg is multi-threaded, so prefer _more
  replicas with concurrency 1–2_ over one process with a high value. Rule of thumb: `cores ≈ concurrency × FFMPEG_THREADS`
  (0 = auto ⇒ one job uses all cores). Memory: ~0.5–1 GB per 1080p job. Disk: `WORKER_TMP_DIR` needs about 3× the
  source size per concurrent job; the worker refuses (retryably) to start a job when free space is lower.
- **Horizontal scaling**: workers are stateless; add replicas pointing at the same Redis and storage. BullMQ distributes
  jobs with locks (`lockDuration` 120 s, auto-renewed); a crashed worker's job is picked up again (`maxStalledCount` 1)
  and starts from scratch (outputs are replaced, callbacks are idempotent). Run story processing on the same fleet
  (`WORKER_STORY_CONCURRENCY`) or deploy dedicated replicas by only enabling the queue you want (split the processes if
  needed).
- **Queue sizing / alerts**: watch `waiting` jobs in `video-processing` (age of the oldest waiting job is the user-visible
  latency), failed jobs, and the API's `close-stale-processing` maintenance job (marks videos stuck in `PROCESSING`).
- **Deploys**: send SIGTERM and allow `WORKER_SHUTDOWN_GRACE_SECONDS` (+ margin) before SIGKILL. Active jobs either finish
  or return to the queue without losing an attempt.
- **Health**: `GET :WORKER_HEALTH_PORT/health` (Redis `PING` + FFmpeg available) for the Docker/Kubernetes probe;
  `/health/live` for liveness. Logs are JSON (pino) with `videoId`, `jobId`, `attempt`; the internal token is redacted.
- **Hardware encoders / other codecs**: the encode arguments are built in one place (`src/pipeline/transcode.ts`). A GPU
  encoder (NVENC/VAAPI) or an extra codec ladder (HEVC/AV1) is an additional argument builder + ladder entry; the HLS
  packaging and reporting need no change except the `CODECS` string (derived from the encoded stream already).

## 8. Failure handling cheat-sheet

| Symptom                                  | Cause / reaction                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Video `FAILED` with a readable message   | Transient/infrastructure failure after all retries. The owner can retry with `upload-complete`.                               |
| Video `REJECTED`                         | Permanent input problem (corrupt, too long, not a video, …). User must upload another file.                                   |
| Video stuck in `QUEUED`/`PROCESSING`     | Worker down or callbacks undeliverable for all retries; the API's `close-stale-processing` job fails it after a timeout.      |
| Jobs failing with `Not enough free disk` | Enlarge `WORKER_TMP_DIR` volume or reduce concurrency.                                                                        |
| FFmpeg timeouts                          | Raise `FFMPEG_TIMEOUT_SECONDS`, use a faster `FFMPEG_PRESET`, or add CPU.                                                     |
| Playback works for some renditions only  | Check CDN/CORS for `.ts` content type `video/mp2t` and that playlists reference existing keys (`aws s3 ls videos/<id>/hls/`). |
