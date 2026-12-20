import { open } from 'node:fs/promises';

export type SniffKind = 'video-container' | 'image' | 'text' | 'unknown';

export interface SniffResult {
  kind: SniffKind;
  /** Human readable label, e.g. `mp4`, `png`. */
  label: string;
}

const IMAGE_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'mif1',
  'msf1',
  'avif',
  'avis',
]);

const startsWith = (buf: Buffer, ascii: string, offset = 0): boolean =>
  buf.length >= offset + ascii.length &&
  buf.toString('latin1', offset, offset + ascii.length) === ascii;

/**
 * Cheap magic-byte check that runs before ffprobe. It rejects images and text based inputs (HLS/concat/
 * SDP playlists, scripts, etc.) so ffmpeg never interprets attacker-controlled "playlists" that could
 * reference other files, and gives accurate messages for "image uploaded as video".
 */
export function sniffBuffer(buf: Buffer): SniffResult {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    return { kind: 'image', label: 'jpeg' };
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return { kind: 'image', label: 'png' };
  if (startsWith(buf, 'GIF87a') || startsWith(buf, 'GIF89a'))
    return { kind: 'image', label: 'gif' };
  if (startsWith(buf, 'RIFF') && startsWith(buf, 'WEBP', 8))
    return { kind: 'image', label: 'webp' };
  if (startsWith(buf, 'BM') && buf.length > 14) return { kind: 'image', label: 'bmp' };
  if (startsWith(buf, 'II*\0') || startsWith(buf, 'MM\0*')) return { kind: 'image', label: 'tiff' };
  if (startsWith(buf, 'RIFF') && startsWith(buf, 'AVI ', 8))
    return { kind: 'video-container', label: 'avi' };
  if (startsWith(buf, 'ftyp', 4)) {
    const brand = buf.toString('latin1', 8, 12).toLowerCase();
    if (IMAGE_BRANDS.has(brand)) return { kind: 'image', label: brand };
    return { kind: 'video-container', label: brand === 'qt  ' ? 'quicktime' : 'mp4' };
  }
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3)
    return { kind: 'video-container', label: 'matroska' };
  if (startsWith(buf, 'OggS')) return { kind: 'video-container', label: 'ogg' };
  if (startsWith(buf, 'FLV\x01')) return { kind: 'video-container', label: 'flv' };
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x3026b275)
    return { kind: 'video-container', label: 'asf' };
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x000001ba)
    return { kind: 'video-container', label: 'mpeg-ps' };
  // QuickTime atoms without ftyp (old .mov): size + moov/mdat/wide/free/skip/pnot
  if (
    buf.length >= 8 &&
    ['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(buf.toString('latin1', 4, 8))
  )
    return { kind: 'video-container', label: 'quicktime' };
  if (buf.length > 188 && buf[0] === 0x47 && buf[188] === 0x47)
    return { kind: 'video-container', label: 'mpeg-ts' };
  if (buf.length > 196 && buf[4] === 0x47 && buf[196] === 0x47)
    return { kind: 'video-container', label: 'mpeg-ts' };

  const head = buf.toString('utf8', 0, Math.min(buf.length, 256)).trimStart();
  if (
    head.startsWith('#EXTM3U') ||
    head.startsWith('ffconcat') ||
    head.startsWith('<') ||
    head.startsWith('{')
  ) {
    return { kind: 'text', label: 'text' };
  }
  const printable = buf
    .subarray(0, Math.min(buf.length, 256))
    .every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127));
  if (printable && buf.length > 0) return { kind: 'text', label: 'text' };
  return { kind: 'unknown', label: 'unknown' };
}

export async function sniffFile(file: string): Promise<SniffResult> {
  const handle = await open(file, 'r');
  try {
    const buf = Buffer.alloc(512);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return sniffBuffer(buf.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}
