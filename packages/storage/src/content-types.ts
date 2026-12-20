import { extname } from 'node:path';

const BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  '3gp': 'video/3gpp',
  ts: 'video/mp2t',
  m4s: 'video/iso.segment',
  m3u8: 'application/vnd.apple.mpegurl',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  json: 'application/json',
  txt: 'text/plain; charset=utf-8',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
};

export const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

/** Best-effort MIME type from a key's extension; used as fallback when no metadata is stored. */
export function contentTypeFromKey(key: string): string {
  const ext = extname(key).slice(1).toLowerCase();
  return BY_EXTENSION[ext] ?? DEFAULT_CONTENT_TYPE;
}

/** Lower-cases and strips parameters (`; charset=…`) so content types compare reliably. */
export function normalizeContentType(value: string | undefined | null): string {
  return (value ?? '').split(';')[0].trim().toLowerCase();
}

/** Cache policy helpers shared by the worker and API. */
export const CACHE_CONTROL = {
  /** Playlists can be rewritten while a video is processing; keep them briefly cacheable. */
  playlist: 'public, max-age=30',
  /** Content-addressed-by-path, never modified after upload. */
  immutable: 'public, max-age=31536000, immutable',
  /** Private or per-user content. */
  private: 'private, max-age=0, no-store',
} as const;
