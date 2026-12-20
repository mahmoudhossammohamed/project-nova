# CDN in front of object storage

## What the platform expects

- `CDN_BASE_URL` (API and worker) is the origin that serves **public** keys: `videos/**`, `avatars/**`, `covers/**`,
  `projects/**`, `stories/**`. The API builds URLs as `${CDN_BASE_URL}/${key}`.
- **Private** prefixes `chat/` and `verification/` never get a public URL. They are served through short-lived
  presigned URLs (S3) or API-signed URLs (local provider) and must **not** be cached by the CDN. Route only the five
  public prefixes to the distribution.
- Uploads go straight from the client to S3 with presigned `PUT` URLs, bypassing the CDN (see `s3-cors.json`).
- S3 presigned URLs cannot sign a prefix, so HLS playlists plus their segments can only be protected with a CDN
  signed-cookie / prefix policy (below). Without one, treat published HLS as public content.

## CloudFront

1. Origin: the bucket with Origin Access Control (OAC); `s3-bucket-policy.json` allows only that distribution to read
   the public prefixes.
2. Behaviours (path pattern → policy):
   - `videos/*/hls/*.m3u8` → cache 5 s to 60 s (playlists), forward `Range`, compression off.
   - other `videos/*/hls/*` (segments) and `videos/*/mp4/*` → `max-age=31536000, immutable` (keys contain the video id
     and are never rewritten); forward `Range`.
   - `avatars/*`, `covers/*`, `projects/*`, `videos/*/thumb.jpg` → long TTL. Stories expire logically in the API, so use
     a shorter TTL (1 h) for `stories/*`.
3. Signed access (optional, for non-public videos): create a key group and use **signed cookies** with a wildcard
   resource `https://cdn.example.com/videos/<videoId>/*`. One cookie covers the master playlist and every relative
   segment URL, which a single signed URL cannot.
4. Response headers policy: `Access-Control-Allow-Origin` for your web origins; expose `Content-Length`,
   `Content-Range`, `ETag`.

## Cloudflare

- Proxy a hostname (e.g. `cdn.example.com`) to the bucket's S3 endpoint (or an R2 custom domain).
- Cache Rules: "Eligible for cache" for the public prefixes with edge TTL from the table below; bypass cache for
  everything else.
- For protected HLS use a WAF token-authentication rule (HMAC token scoped to `/videos/<id>/`) instead of CloudFront
  cookies.

## Cache headers

Set `Cache-Control` at the CDN (response-header policy / Cache Rule) rather than per object, so TTLs can be tuned without
rewriting data:

| Object               | Cache-Control                                        |
| -------------------- | ---------------------------------------------------- |
| HLS playlist `.m3u8` | `public, max-age=30`                                 |
| HLS segment, MP4     | `public, max-age=31536000, immutable`                |
| Thumbnails, images   | `public, max-age=86400` (immutable if keys are UUID) |
| Stories              | `public, max-age=3600`                               |

Invalidations are rarely needed: moderation takedowns delete the objects and the API stops returning their URLs. For
urgent removal invalidate `/videos/<id>/*`.
