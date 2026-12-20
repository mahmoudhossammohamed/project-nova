import { promises as fs } from 'node:fs';
import sharp from 'sharp';
import type { FfmpegConfig } from '../config';
import { FailureReason, PermanentProcessingError, TransientProcessingError } from '../errors';
import { baseFfmpegArgs } from '../ffmpeg/decode-check';
import { runProcess } from '../ffmpeg/run';

export const THUMBNAIL_MAX_WIDTH = 720;
/** ffmpeg MJPEG quality scale (2 = best … 31 = worst); 4 ≈ visually lossless at ~60–120 KB. */
const FFMPEG_JPEG_QUALITY = 4;
const SHARP_JPEG_QUALITY = 82;
const MAX_INPUT_PIXELS = 64_000_000;

const evenFloor = (n: number): number => Math.max(2, Math.floor(n / 2) * 2);

/** Thumbnail dimensions for a given display size: ≤720 wide, aspect preserved, never upscaled, even. */
export function thumbnailSize(
  displayWidth: number,
  displayHeight: number,
): { width: number; height: number } {
  const width = evenFloor(Math.min(THUMBNAIL_MAX_WIDTH, displayWidth));
  const height = evenFloor((displayHeight * width) / displayWidth);
  return { width, height };
}

export interface ThumbnailInput {
  sourcePath: string;
  outputPath: string;
  videoStreamIndex: number;
  /** Position on the SOURCE timeline, seconds. */
  atSec: number;
  displayWidth: number;
  displayHeight: number;
}

export function buildThumbnailArgs(input: ThumbnailInput, atSec: number): string[] {
  const { width, height } = thumbnailSize(input.displayWidth, input.displayHeight);
  return [
    ...baseFfmpegArgs(),
    ...(atSec > 0 ? ['-ss', atSec.toFixed(3)] : []),
    '-i',
    input.sourcePath,
    '-map',
    `0:${input.videoStreamIndex}`,
    '-frames:v',
    '1',
    '-vf',
    `scale=${width}:${height}:flags=lanczos,setsar=1,format=yuvj420p`,
    '-q:v',
    String(FFMPEG_JPEG_QUALITY),
    '-update',
    '1',
    '-f',
    'image2',
    input.outputPath,
  ];
}

/** Extracts one JPEG frame. If the requested position yields nothing (seek past the last frame), retries at 0. */
export async function extractThumbnail(
  input: ThumbnailInput,
  ffmpeg: FfmpegConfig,
  signal?: AbortSignal,
): Promise<void> {
  for (const at of input.atSec > 0 ? [input.atSec, 0] : [0]) {
    await fs.rm(input.outputPath, { force: true });
    const result = await runProcess(ffmpeg.ffmpegPath, buildThumbnailArgs(input, at), {
      timeoutMs: Math.min(ffmpeg.timeoutMs, 120_000),
      signal,
    });
    if (result.timedOut || result.signal) {
      throw new TransientProcessingError(
        `ffmpeg thumbnail extraction was terminated (${result.signal ?? 'timeout'})`,
      );
    }
    const stat = await fs.stat(input.outputPath).catch(() => null);
    if (result.exitCode === 0 && stat && stat.size > 0) return;
    if (at === 0) {
      throw new PermanentProcessingError(
        FailureReason.CORRUPT_MEDIA,
        'A thumbnail could not be created; the video appears to be corrupted.',
        { cause: new Error(result.stderr.trim().slice(-500)) },
      );
    }
  }
}

/** Normalises a user supplied cover image: EXIF-rotated, metadata stripped, ≤720 px wide JPEG. */
export async function normalizeCoverImage(inputPath: string, outputPath: string): Promise<void> {
  try {
    await sharp(inputPath, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: THUMBNAIL_MAX_WIDTH, withoutEnlargement: true })
      .flatten({ background: '#000000' })
      .jpeg({ quality: SHARP_JPEG_QUALITY, mozjpeg: false })
      .toFile(outputPath);
  } catch (err) {
    throw new PermanentProcessingError(
      FailureReason.INVALID_IMAGE,
      'The cover image could not be read.',
      {
        cause: err,
      },
    );
  }
}
