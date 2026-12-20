# @nova/storage

Object-storage abstraction shared by the API and the video worker. One interface
(`StorageProvider`, see `src/types.ts`), two providers:

| Provider                         | Use                                      | Signed URLs                                                                       | Notes                                                          |
| -------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `LocalStorageProvider` (`local`) | development, tests, single-node installs | HMAC-SHA256 tokens verified by the API (`/api/v1/storage/local`, `/api/v1/media`) | files on a volume shared by API and worker                     |
| `S3StorageProvider` (`s3`)       | production                               | native S3 presigned URLs                                                          | AWS S3, SeaweedFS, MinIO, Cloudflare R2, … (path-style option) |

```ts
import { createStorageProvider, storageConfigFromEnv } from '@nova/storage';

const storage = createStorageProvider(storageConfigFromEnv(process.env));
const { url, headers } = await storage.createUploadUrl({
  key: 'videos/<id>/source.mp4',
  contentType: 'video/mp4',
  sizeBytes: 12_345_678,
  expiresInSeconds: 900,
});
```

Keys come from `storageKeys` in `@nova/shared-contracts`. Every method validates keys with
`assertStorageKey` (the shared `assertSafeKey` + no empty/dot-leading segments, control characters,
trailing slash, > 1024 chars). Prefix operations require a trailing `/`
(`videos/ab/` never matches `videos/abc/…`); `deletePrefix('')` is rejected.

## Configuration (`storageConfigFromEnv`)

Reads the shared catalogue (`docs/api/API_CONTRACT.md` §6) and throws a `StorageConfigError` that lists
**all** problems at once.

| Variable                                                | Provider | Default / rule                                                                                              |
| ------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                              | both     | `production` enables the strict rules below                                                                 |
| `STORAGE_PROVIDER`                                      | both     | `local` or `s3`; default `local` outside production, **required** in production                             |
| `STORAGE_ALLOW_LOCAL_IN_PRODUCTION`                     | local    | production refuses `local` unless this is `true`                                                            |
| `STORAGE_LOCAL_DIR`                                     | local    | default `<workspace root>/.data/storage` (so API and worker share it in dev); required in production        |
| `API_PUBLIC_URL`                                        | local    | default `http://localhost:3000` outside production; required in production                                  |
| `MEDIA_SIGNING_SECRET`                                  | local    | dev default `DEV_MEDIA_SIGNING_SECRET` outside production; in production ≥ 32 chars and not a placeholder   |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | s3       | required                                                                                                    |
| `S3_REGION`                                             | s3       | default `us-east-1`                                                                                         |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`                    | s3       | optional (MinIO/SeaweedFS/R2 need endpoint + path-style)                                                    |
| `CDN_BASE_URL`                                          | both     | public (non-private) keys are served from `{CDN_BASE_URL}/<key>`; private keys are never served via the CDN |

## Local provider

Layout below `rootDir`:

```
<key>                       object bytes (written to .nova-tmp first, then rename → atomic)
.nova-meta/<key>.json       sidecar { contentType, cacheControl }
.nova-tmp/<uuid>.part       in-flight writes (never visible as objects)
```

_Content type_ is persisted in the sidecar (authoritative; the API stores what the client declared
and signed). If the sidecar is missing (file copied by hand) the type is derived from the extension.
Because keys cannot contain dot-leading segments, `.nova-meta` / `.nova-tmp` can never collide with
an object. Path safety: key validation → lexical containment inside the **real** root → `realpath`
containment (symlinks pointing outside the root behave like missing objects and cannot be written
through).

Extras for the API controller (additive to the interface): `getMetadata(key)`
(size, content type, cache-control, etag, mtime), `getStream(key, { start, end })` (Range requests),
`put({ …, maxBytes })` (aborts with `PayloadTooLargeError`, stores nothing).

### Signed URL scheme

```
PUT {API_PUBLIC_URL}/api/v1/storage/local/<key>?exp=<unix>&max=<bytes>&sig=<hex>
GET {API_PUBLIC_URL}/api/v1/media/<key>?exp=<unix>&sig=<hex>
GET {API_PUBLIC_URL}/api/v1/media/<entryKey>?exp=<unix>&prefix=<prefix/>&sig=<hex>
```

`sig = hex(HMAC-SHA256(MEDIA_SIGNING_SECRET, "nova-local-v1\nMETHOD\nkey:<key>|prefix:<prefix/>\nexp\ncontentType\nmax"))`

- **Upload tokens** bind method `PUT`, the key, the `Content-Type` header (media type, case-insensitive,
  parameters ignored), the max size (`max`, enforce while streaming) and the expiry. `max` is part of the
  URL (so the controller can enforce it) and part of the signature (so it cannot be raised).
- **Object read tokens** bind `GET`/`HEAD`, the key and the expiry.
- **Prefix read tokens** bind the prefix + expiry; any key under the prefix verifies (HLS playlist,
  renditions and segments of one video). The prefix must end in `/` and the request key is validated
  (no `..`, no empty segments) before `startsWith(prefix)` is checked, so sibling ids
  (`videos/abcd/…` vs `videos/abc/`) and traversal cannot escape. A prefix token can never be used for `PUT`.
- Signatures are compared with `timingSafeEqual`; tokens expire at `exp` (default max TTL 7 days).

The controller (API) only needs the pure helper:

```ts
const verdict = verifyLocalRequest({
  method: req.method,
  key,
  query: req.query,
  secret,
  contentType: req.headers['content-type'],
});
if (!verdict.ok) throw new ForbiddenException(); // same 403 for every reason
// verdict.kind: 'upload' (verdict.maxBytes) | 'object' | 'prefix'
```

Failure reasons: `missing-token`, `malformed-token`, `invalid-key`, `method-not-allowed`,
`method-mismatch`, `bad-signature`, `expired`, `prefix-mismatch` (log them, never return them).

**Relative URLs in HLS playlists.** Clients drop the query string when resolving a relative playlist
URI, so a prefix token would not reach `720p/index.m3u8` or the segments. When serving an `.m3u8`
with a prefix token, rewrite it with `appendQueryToPlaylist(text, originalQueryString)`, which appends the
token to every relative URI (segment lines and `URI="…"` attributes) and leaves absolute URLs alone.

## S3 provider

- Presigned **PUT** signs `content-type` **and** `content-length` (exact declared size; a presigned PUT
  cannot express a size range — a different type or length is rejected by the storage server, verified
  against SeaweedFS). Disable with `bindContentLength: false` if a client cannot send a length.
- The client sets `requestChecksumCalculation: 'WHEN_REQUIRED'` — newer SDKs otherwise add CRC32 checksum
  parameters that make presigned PUTs unusable for plain HTTP clients and older S3-compatibles.
- `upload` uses one `PutObject` up to 8 MiB and multipart (`@aws-sdk/lib-storage`) above;
  `put` with a stream uses multipart; `deletePrefix` = list + `DeleteObjects` batches of 1000 (partial failures throw).
- `getPublicUrl`: `CDN_BASE_URL` → else path-style `endpoint/bucket/key` (`S3_FORCE_PATH_STYLE`) → else
  virtual-hosted URL. `isPrivateKey` keys (`chat/`, `verification/`) never get a public URL; `getUrl`
  presigns them at the bucket (never via the CDN).
- `createPrefixReadUrl` **cannot** sign a prefix on S3: it returns a presigned URL for `entryKey`. For private
  HLS use CloudFront signed cookies / a path-prefix policy, or serve through the API (see
  `docs/architecture/VIDEO_PIPELINE.md`).

## Tests

```bash
npm test -w @nova/storage          # unit tests (real filesystem, mocked S3 client) – 48 tests
npm run lint -w @nova/storage
```

### Optional S3 integration test (real server)

Gated by `NOVA_S3_TEST_ENDPOINT`; it creates a unique bucket per run and deletes it afterwards. It checks
presigned PUT/GET against a real server (content-type / content-length enforcement, signature tampering),
multipart upload integrity and `deletePrefix` over several listing pages.

Dev S3-compatible server: **SeaweedFS** (`chrislusf/seaweedfs`) — the compose file exposes it as the optional S3
service. `minio/minio` images are no longer pulled from Docker Hub; any S3-compatible server works:

```bash
NOVA_S3_TEST_ENDPOINT=http://localhost:59101 \
NOVA_S3_TEST_ACCESS_KEY=novas3key NOVA_S3_TEST_SECRET_KEY=novas3secret-dev \
  npm run test:s3 -w @nova/storage
```

For the app itself against that server:
`STORAGE_PROVIDER=s3 S3_ENDPOINT=http://localhost:59101 S3_FORCE_PATH_STYLE=true S3_BUCKET=nova-dev S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=…`
(create the bucket first: `PUT /<bucket>` through any S3 client).
