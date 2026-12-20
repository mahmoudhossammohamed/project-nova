import { FailureReason, PermanentProcessingError } from '../errors';
import type { ProbeResult, VideoStreamInfo } from '../ffmpeg/probe';
import { MIN_CLIP_SECONDS, resolveClipRange, type ClipRange, type TrimRequest } from './trim';
import type { SniffResult } from './sniff';

export const ALLOWED_VIDEO_CODECS: ReadonlySet<string> = new Set([
  'h264',
  'hevc',
  'vp8',
  'vp9',
  'av1',
  'mpeg4',
  'mpeg2video',
  'h263',
  'prores',
]);

/** Container demuxers we refuse even if the magic bytes passed (playlist/protocol style inputs, still images). */
const BLOCKED_FORMAT_PATTERN =
  /(^|,)(image2|image2pipe|[a-z0-9]+_pipe|hls|applehttp|concat|sdp|rtsp|rtp|dash|lavfi|ffmetadata|tty|rawvideo)(,|$)/;

export const MIN_DIMENSION = 16;
export const MAX_DIMENSION = 7680;
export const MAX_PIXELS = 8192 * 4320;
/** Hard cap on source length when only a part of it is kept (limits decode time spent skipping). */
export const MAX_TRIMMED_SOURCE_SECONDS = 60 * 60;

export interface ValidationLimits {
  maxVideoSeconds: number;
  maxVideoBytes: number;
}

export interface ValidatedSource {
  video: VideoStreamInfo;
  hasAudio: boolean;
  /** Duration of the whole source, seconds. */
  sourceDurationSec: number;
  clip: ClipRange;
  /** Display dimensions: rotation and sample aspect ratio applied. */
  displayWidth: number;
  displayHeight: number;
}

export function displayDimensions(video: VideoStreamInfo): { width: number; height: number } {
  const sar = video.sarNum / video.sarDen;
  let width = video.width;
  let height = video.height;
  if (sar > 1) width = Math.round(width * sar);
  else if (sar < 1) height = Math.round(height / sar);
  return video.rotation === 90 || video.rotation === 270
    ? { width: height, height: width }
    : { width, height };
}

export function assertSourceSize(sizeBytes: number, limits: ValidationLimits): void {
  if (sizeBytes <= 0) {
    throw new PermanentProcessingError(FailureReason.SOURCE_EMPTY, 'The uploaded file is empty.');
  }
  if (sizeBytes > limits.maxVideoBytes) {
    throw new PermanentProcessingError(
      FailureReason.SOURCE_TOO_LARGE,
      `The file is larger than the allowed ${Math.round(limits.maxVideoBytes / (1024 * 1024))} MB.`,
    );
  }
}

/** Rejects non-video inputs from the first bytes, before any decoder sees them. */
export function assertLooksLikeVideo(sniff: SniffResult): void {
  if (sniff.kind === 'image') {
    throw new PermanentProcessingError(
      FailureReason.NOT_A_VIDEO,
      'The file is an image, not a video.',
    );
  }
  if (sniff.kind === 'text' || sniff.kind === 'unknown') {
    throw new PermanentProcessingError(
      FailureReason.UNSUPPORTED_FORMAT,
      'The file is not a recognised video format.',
    );
  }
}

/** Pure validation of an ffprobe result (decodability is checked separately by {@link decodeCheck}). */
export function validateProbe(
  probe: ProbeResult,
  sizeBytes: number,
  limits: ValidationLimits,
  trim: TrimRequest = {},
): ValidatedSource {
  assertSourceSize(sizeBytes, limits);

  if (BLOCKED_FORMAT_PATTERN.test(probe.formatName)) {
    throw new PermanentProcessingError(
      FailureReason.UNSUPPORTED_FORMAT,
      probe.formatName.startsWith('image2') || probe.formatName.endsWith('_pipe')
        ? 'The file is an image, not a video.'
        : 'The file is not a recognised video format.',
    );
  }

  const video = probe.video;
  if (!video) {
    throw new PermanentProcessingError(
      FailureReason.NO_VIDEO_STREAM,
      probe.audio
        ? 'The file contains only audio and no video.'
        : 'The file does not contain a video stream.',
    );
  }
  if (!ALLOWED_VIDEO_CODECS.has(video.codec)) {
    throw new PermanentProcessingError(
      FailureReason.UNSUPPORTED_CODEC,
      `The video codec "${video.codec}" is not supported.`,
    );
  }

  const { width, height } = displayDimensions(video);
  if (
    video.width < 1 ||
    video.height < 1 ||
    Math.min(width, height) < MIN_DIMENSION ||
    Math.max(width, height) > MAX_DIMENSION ||
    width * height > MAX_PIXELS
  ) {
    throw new PermanentProcessingError(
      FailureReason.INVALID_DIMENSIONS,
      `The video resolution ${width}×${height} is not supported.`,
    );
  }

  const sourceDurationSec = probe.durationSec ?? video.durationSec;
  if (sourceDurationSec === null || !Number.isFinite(sourceDurationSec) || sourceDurationSec <= 0) {
    throw new PermanentProcessingError(
      FailureReason.DURATION_UNKNOWN,
      'The duration of the video could not be determined.',
    );
  }
  if (sourceDurationSec < MIN_CLIP_SECONDS) {
    throw new PermanentProcessingError(
      FailureReason.TOO_SHORT,
      `The video is too short (minimum ${MIN_CLIP_SECONDS} seconds).`,
    );
  }

  const clip = resolveClipRange(sourceDurationSec, trim);
  if (clip.trimmed && sourceDurationSec > MAX_TRIMMED_SOURCE_SECONDS) {
    throw new PermanentProcessingError(
      FailureReason.TOO_LONG,
      `The source video is too long to trim (maximum ${MAX_TRIMMED_SOURCE_SECONDS / 60} minutes).`,
    );
  }
  if (clip.durationSec > limits.maxVideoSeconds + 0.5) {
    throw new PermanentProcessingError(
      FailureReason.TOO_LONG,
      `The video is longer than the allowed ${limits.maxVideoSeconds} seconds.`,
    );
  }

  return {
    video,
    hasAudio: probe.audio !== null,
    sourceDurationSec,
    clip,
    displayWidth: width,
    displayHeight: height,
  };
}
