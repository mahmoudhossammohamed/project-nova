# 0003 – Direct-to-storage uploads and HLS delivery

**Context.** Videos are large; proxying them through the API or storing them in the database does not scale.
**Decision.** Clients obtain a signed upload URL (`POST /uploads`, `POST /videos`) and upload straight to object storage. Completion is verified (HEAD + magic bytes) and tracked as a `MediaAsset`. The worker produces an HLS ladder (never upscaling) plus a progressive MP4 fallback and a thumbnail. Storage and CDN are behind the `@nova/storage` interface (`local` for development, `s3` for any S3-compatible store). Private objects are only served through short-lived signed URLs; non-public videos are served via prefix-signed access.
**Consequences.** API stays light; providers are replaceable; the local adapter implements the same signed-URL protocol so development mirrors production. Server-side trimming keeps the client free of native FFmpeg dependencies.
