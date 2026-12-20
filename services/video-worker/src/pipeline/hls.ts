import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { FfmpegConfig } from '../config';
import { FailureReason, PermanentProcessingError, TransientProcessingError } from '../errors';
import { baseFfmpegArgs } from '../ffmpeg/decode-check';
import type { ProbeResult } from '../ffmpeg/probe';
import { runProcess } from '../ffmpeg/run';
import { HLS_SEGMENT_SECONDS } from './ladder';

export interface HlsSegment {
  file: string;
  durationSec: number;
  sizeBytes: number;
}

export interface HlsRendition {
  /** Directory that holds `index.m3u8` and the segments. */
  dir: string;
  playlistPath: string;
  segments: HlsSegment[];
  /** Peak segment bitrate in bits/s (HLS `BANDWIDTH`). */
  peakBitrate: number;
  /** Mean bitrate in bits/s (HLS `AVERAGE-BANDWIDTH`). */
  averageBitrate: number;
}

export const SEGMENT_PATTERN = 'seg_%05d.ts';

export function buildHlsArgs(encodedPath: string, dir: string): string[] {
  return [
    ...baseFfmpegArgs(),
    '-i',
    encodedPath,
    '-map',
    '0',
    '-c',
    'copy',
    '-f',
    'hls',
    '-hls_time',
    String(HLS_SEGMENT_SECONDS),
    '-hls_playlist_type',
    'vod',
    '-hls_segment_type',
    'mpegts',
    '-hls_flags',
    'independent_segments',
    '-hls_list_size',
    '0',
    '-start_number',
    '0',
    '-hls_segment_filename',
    path.join(dir, SEGMENT_PATTERN),
    path.join(dir, 'index.m3u8'),
  ];
}

export interface ParsedMediaPlaylist {
  segments: Array<{ uri: string; durationSec: number }>;
  hasEndList: boolean;
  targetDuration: number | null;
  playlistType: string | null;
}

/** Minimal media-playlist parser (enough to validate what FFmpeg produced and to size the segments). */
export function parseMediaPlaylist(text: string): ParsedMediaPlaylist {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  if (lines[0] !== '#EXTM3U') throw new Error('Not an M3U8 playlist');
  const segments: ParsedMediaPlaylist['segments'] = [];
  let pendingDuration: number | null = null;
  let hasEndList = false;
  let targetDuration: number | null = null;
  let playlistType: string | null = null;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      pendingDuration = Number.parseFloat(line.slice('#EXTINF:'.length));
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDuration = Number.parseInt(line.slice('#EXT-X-TARGETDURATION:'.length), 10);
    } else if (line.startsWith('#EXT-X-PLAYLIST-TYPE:')) {
      playlistType = line.slice('#EXT-X-PLAYLIST-TYPE:'.length);
    } else if (line === '#EXT-X-ENDLIST') {
      hasEndList = true;
    } else if (line !== '' && !line.startsWith('#')) {
      if (pendingDuration === null || !Number.isFinite(pendingDuration)) {
        throw new Error(`Segment ${line} has no #EXTINF duration`);
      }
      segments.push({ uri: line, durationSec: pendingDuration });
      pendingDuration = null;
    }
  }
  return { segments, hasEndList, targetDuration, playlistType };
}

/** Stream-copies an encoded MP4 rung into independent 4 s MPEG-TS segments plus a VOD media playlist. */
export async function packageHlsRendition(
  encodedPath: string,
  dir: string,
  ffmpeg: FfmpegConfig,
  signal?: AbortSignal,
): Promise<HlsRendition> {
  await fs.mkdir(dir, { recursive: true });
  const result = await runProcess(ffmpeg.ffmpegPath, buildHlsArgs(encodedPath, dir), {
    timeoutMs: ffmpeg.timeoutMs,
    signal,
  });
  if (result.timedOut || result.signal || result.exitCode !== 0) {
    throw new TransientProcessingError(
      `ffmpeg HLS packaging failed (${result.signal ?? result.exitCode}): ${result.stderr.trim().slice(-500)}`,
    );
  }

  const playlistPath = path.join(dir, 'index.m3u8');
  let parsed: ParsedMediaPlaylist;
  try {
    parsed = parseMediaPlaylist(await fs.readFile(playlistPath, 'utf8'));
  } catch (err) {
    throw new TransientProcessingError('ffmpeg produced an invalid HLS playlist', { cause: err });
  }
  if (parsed.segments.length === 0 || !parsed.hasEndList) {
    throw new TransientProcessingError('ffmpeg produced an incomplete HLS playlist');
  }

  const segments: HlsSegment[] = [];
  for (const seg of parsed.segments) {
    // Names come from our own `-hls_segment_filename`; still refuse anything that is not a plain file name.
    if (seg.uri !== path.basename(seg.uri))
      throw new TransientProcessingError(`Unexpected segment URI ${seg.uri}`);
    const stat = await fs.stat(path.join(dir, seg.uri));
    segments.push({ file: seg.uri, durationSec: seg.durationSec, sizeBytes: stat.size });
  }

  const totalBits = segments.reduce((sum, s) => sum + s.sizeBytes * 8, 0);
  const totalSec = segments.reduce((sum, s) => sum + s.durationSec, 0);
  const peakBitrate = Math.round(
    Math.max(...segments.map((s) => (s.sizeBytes * 8) / Math.max(s.durationSec, 0.001))),
  );
  return {
    dir,
    playlistPath,
    segments,
    peakBitrate,
    averageBitrate: Math.round(totalBits / Math.max(totalSec, 0.001)),
  };
}

const PROFILE_IDC: Record<string, number> = {
  baseline: 66,
  'constrained baseline': 66,
  main: 77,
  extended: 88,
  high: 100,
  'high 10': 110,
  'high 4:2:2': 122,
  'high 4:4:4 predictive': 244,
};

/** RFC 6381 codec string for the encoded rung (`avc1.PPCCLL[,mp4a.40.2]`). */
export function codecsString(probe: ProbeResult): string {
  const video = probe.video;
  const profileName = (video?.profile ?? 'High').toLowerCase();
  const profileIdc = PROFILE_IDC[profileName] ?? 100;
  const constraints = profileName === 'constrained baseline' ? 0xc0 : 0x00;
  const level = video?.level && video.level > 0 ? video.level : 40;
  const hex = (n: number): string => n.toString(16).padStart(2, '0');
  const parts = [`avc1.${hex(profileIdc)}${hex(constraints)}${hex(level)}`];
  if (probe.audio) parts.push('mp4a.40.2');
  return parts.join(',');
}

export interface MasterVariant {
  uri: string;
  bandwidth: number;
  averageBandwidth: number;
  width: number;
  height: number;
  frameRate: number;
  codecs: string;
}

/** Builds the HLS master playlist (variants ascending by bandwidth; relative URIs). */
export function buildMasterPlaylist(variants: MasterVariant[]): string {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (const v of [...variants].sort((a, b) => a.bandwidth - b.bandwidth)) {
    const attrs = [
      `BANDWIDTH=${v.bandwidth}`,
      `AVERAGE-BANDWIDTH=${v.averageBandwidth}`,
      `RESOLUTION=${v.width}x${v.height}`,
      `FRAME-RATE=${v.frameRate.toFixed(3)}`,
      `CODECS="${v.codecs}"`,
    ];
    lines.push(`#EXT-X-STREAM-INF:${attrs.join(',')}`, v.uri);
  }
  return `${lines.join('\n')}\n`;
}

/** Throws `CORRUPT_MEDIA` when an encoded output is much shorter than the requested clip (truncated input). */
export function assertEncodedDuration(actualSec: number | null, expectedSec: number): void {
  if (actualSec === null || actualSec <= 0) {
    throw new TransientProcessingError('Encoded output has no duration');
  }
  if (actualSec < expectedSec * 0.7 && expectedSec - actualSec > 1) {
    throw new PermanentProcessingError(
      FailureReason.CORRUPT_MEDIA,
      'The video appears to be truncated or corrupted.',
      { cause: new Error(`expected ${expectedSec}s, encoded ${actualSec}s`) },
    );
  }
}
