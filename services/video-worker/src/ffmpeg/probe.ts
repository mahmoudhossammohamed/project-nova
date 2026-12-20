import { PermanentProcessingError, FailureReason, TransientProcessingError } from '../errors';
import { runProcess } from './run';

export interface VideoStreamInfo {
  index: number;
  codec: string;
  profile?: string;
  level?: number;
  /** Coded width/height (before rotation and sample-aspect-ratio). */
  width: number;
  height: number;
  /** Sample aspect ratio as numerator/denominator (1/1 when unknown). */
  sarNum: number;
  sarDen: number;
  /** Clockwise display rotation in degrees: 0, 90, 180 or 270. */
  rotation: 0 | 90 | 180 | 270;
  fps: number | null;
  durationSec: number | null;
  pixFmt?: string;
  bitRate?: number;
  nbFrames?: number;
  interlaced: boolean;
  attachedPicture: boolean;
}

export interface AudioStreamInfo {
  index: number;
  codec: string;
  channels?: number;
  sampleRate?: number;
  bitRate?: number;
  durationSec: number | null;
}

export interface ProbeResult {
  formatName: string;
  durationSec: number | null;
  sizeBytes: number | null;
  bitRate: number | null;
  video: VideoStreamInfo | null;
  audio: AudioStreamInfo | null;
  streamCount: number;
}

interface RawStream {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  level?: number;
  width?: number;
  height?: number;
  sample_aspect_ratio?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
  pix_fmt?: string;
  bit_rate?: string;
  nb_frames?: string;
  field_order?: string;
  channels?: number;
  sample_rate?: string;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
  side_data_list?: Array<{ side_data_type?: string; rotation?: number }>;
}

interface RawProbe {
  streams?: RawStream[];
  format?: { format_name?: string; duration?: string; size?: string; bit_rate?: string };
}

const num = (v: string | number | undefined): number | null => {
  if (v === undefined || v === 'N/A' || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function parseRational(value: string | undefined): number | null {
  if (!value) return null;
  const [a, b] = value.split('/');
  const numerator = Number(a);
  const denominator = b === undefined ? 1 : Number(b);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0)
    return null;
  const result = numerator / denominator;
  return result > 0 ? result : null;
}

function parseSar(value: string | undefined): [number, number] {
  if (!value || value === 'N/A') return [1, 1];
  const [a, b] = value.split(':').map(Number);
  return Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0 ? [a, b] : [1, 1];
}

/** ffprobe reports the display matrix as counter-clockwise degrees (e.g. -90 = rotate 90° clockwise). */
export function normalizeRotation(stream: RawStream): 0 | 90 | 180 | 270 {
  let degrees = 0;
  const matrix = stream.side_data_list?.find((d) => typeof d.rotation === 'number');
  if (matrix?.rotation !== undefined) degrees = -matrix.rotation;
  else if (stream.tags?.rotate !== undefined) degrees = Number(stream.tags.rotate) || 0;
  const normalized = (((Math.round(degrees / 90) * 90) % 360) + 360) % 360;
  return normalized as 0 | 90 | 180 | 270;
}

export function parseProbeOutput(json: unknown): ProbeResult {
  const raw = (json ?? {}) as RawProbe;
  const streams = raw.streams ?? [];

  const videoRaw = streams.find(
    (s) => s.codec_type === 'video' && !s.disposition?.attached_pic && s.codec_name,
  );
  const audioRaw = streams.find((s) => s.codec_type === 'audio' && s.codec_name);

  const video: VideoStreamInfo | null = videoRaw
    ? {
        index: videoRaw.index ?? 0,
        codec: videoRaw.codec_name ?? 'unknown',
        profile: videoRaw.profile,
        level: videoRaw.level,
        width: videoRaw.width ?? 0,
        height: videoRaw.height ?? 0,
        sarNum: parseSar(videoRaw.sample_aspect_ratio)[0],
        sarDen: parseSar(videoRaw.sample_aspect_ratio)[1],
        rotation: normalizeRotation(videoRaw),
        fps: pickFrameRate(videoRaw),
        durationSec: num(videoRaw.duration),
        pixFmt: videoRaw.pix_fmt,
        bitRate: num(videoRaw.bit_rate) ?? undefined,
        nbFrames: num(videoRaw.nb_frames) ?? undefined,
        interlaced:
          !!videoRaw.field_order && !['progressive', 'unknown'].includes(videoRaw.field_order),
        attachedPicture: false,
      }
    : null;

  const audio: AudioStreamInfo | null = audioRaw
    ? {
        index: audioRaw.index ?? 0,
        codec: audioRaw.codec_name ?? 'unknown',
        channels: audioRaw.channels,
        sampleRate: num(audioRaw.sample_rate) ?? undefined,
        bitRate: num(audioRaw.bit_rate) ?? undefined,
        durationSec: num(audioRaw.duration),
      }
    : null;

  return {
    formatName: raw.format?.format_name ?? 'unknown',
    durationSec: num(raw.format?.duration),
    sizeBytes: num(raw.format?.size),
    bitRate: num(raw.format?.bit_rate),
    video,
    audio,
    streamCount: streams.length,
  };
}

/** Prefers the average rate (VFR phone videos report 60 fps `r_frame_rate` but ~30 average). */
function pickFrameRate(stream: RawStream): number | null {
  const avg = parseRational(stream.avg_frame_rate);
  const real = parseRational(stream.r_frame_rate);
  const pick = avg ?? real;
  return pick !== null && pick >= 1 && pick <= 1000 ? pick : null;
}

const CORRUPT_PATTERNS = [
  /Invalid data found when processing input/i,
  /moov atom not found/i,
  /End of file/i,
  /could not find codec parameters/i,
  /Invalid NAL unit/i,
  /partial file/i,
  /Error while decoding stream/i,
  /Header missing/i,
  /Failed to read frame size/i,
];

export function looksLikeCorruptInput(stderr: string): boolean {
  return CORRUPT_PATTERNS.some((p) => p.test(stderr));
}

export interface ProbeOptions {
  ffprobePath: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** `ffprobe` as JSON. Network protocols are disabled so crafted files cannot make it fetch URLs. */
export async function probeFile(file: string, options: ProbeOptions): Promise<ProbeResult> {
  const result = await runProcess(
    options.ffprobePath,
    [
      '-v',
      'error',
      '-hide_banner',
      '-protocol_whitelist',
      'file',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      '-i',
      file,
    ],
    { timeoutMs: options.timeoutMs, signal: options.signal, captureBytes: 4 * 1024 * 1024 },
  );
  if (result.timedOut || result.signal) {
    throw new TransientProcessingError(`ffprobe was terminated (${result.signal ?? 'timeout'})`);
  }
  if (result.exitCode !== 0) {
    if (looksLikeCorruptInput(result.stderr) || result.exitCode === 1) {
      throw new PermanentProcessingError(
        FailureReason.CORRUPT_MEDIA,
        'The file is corrupted or is not a supported video format.',
        { cause: new Error(result.stderr.trim().slice(-500)) },
      );
    }
    throw new TransientProcessingError(
      `ffprobe exited with ${result.exitCode}: ${result.stderr.trim().slice(-500)}`,
    );
  }
  try {
    return parseProbeOutput(JSON.parse(result.stdout));
  } catch (err) {
    throw new TransientProcessingError('ffprobe returned unparsable output', { cause: err });
  }
}
