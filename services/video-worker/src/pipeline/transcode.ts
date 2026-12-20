import * as path from 'node:path';
import type { FfmpegConfig } from '../config';
import { FailureReason, PermanentProcessingError, TransientProcessingError } from '../errors';
import { baseFfmpegArgs } from '../ffmpeg/decode-check';
import { looksLikeCorruptInput } from '../ffmpeg/probe';
import { runProcess } from '../ffmpeg/run';
import { gopFrames, type Rung } from './ladder';

export interface EncodeInput {
  sourcePath: string;
  outputPath: string;
  /** Index of the video stream inside the source. */
  videoStreamIndex: number;
  /** Index of the audio stream to include; `null` produces a silent (audio-less) rendition. */
  audioStreamIndex: number | null;
  rung: Rung;
  fps: { value: number; expr: string };
  interlaced: boolean;
  startSec: number;
  durationSec: number;
}

/**
 * FFmpeg arguments for one H.264/AAC rendition. Everything is passed as an argument array (no shell),
 * and only numbers/enums derived from probe results are interpolated into filter strings – never file
 * names or user supplied text.
 */
export function buildEncodeArgs(
  input: EncodeInput,
  ffmpeg: Pick<FfmpegConfig, 'preset' | 'threads'>,
): string[] {
  const { rung, fps } = input;
  const gop = gopFrames(fps.value);
  const filters = [
    ...(input.interlaced ? ['yadif=mode=send_frame:deint=interlaced'] : []),
    `fps=${fps.expr}`,
    `scale=${rung.width}:${rung.height}:flags=lanczos`,
    'setsar=1',
    'format=yuv420p',
  ].join(',');

  return [
    ...baseFfmpegArgs(),
    '-progress',
    'pipe:1',
    '-nostats',
    ...(input.startSec > 0 ? ['-ss', input.startSec.toFixed(3)] : []),
    '-i',
    input.sourcePath,
    '-t',
    input.durationSec.toFixed(3),
    '-map',
    `0:${input.videoStreamIndex}`,
    ...(input.audioStreamIndex !== null ? ['-map', `0:${input.audioStreamIndex}`] : ['-an']),
    '-vf',
    filters,
    '-c:v',
    'libx264',
    '-preset',
    ffmpeg.preset,
    '-profile:v',
    'high',
    '-crf',
    String(rung.crf),
    '-maxrate',
    `${rung.maxrateKbps}k`,
    '-bufsize',
    `${rung.bufsizeKbps}k`,
    '-g',
    String(gop),
    '-keyint_min',
    String(gop),
    '-sc_threshold',
    '0',
    '-force_key_frames',
    'expr:gte(t,n_forced*2)',
    ...(ffmpeg.threads > 0 ? ['-threads', String(ffmpeg.threads)] : []),
    ...(input.audioStreamIndex !== null
      ? [
          '-c:a',
          'aac',
          '-b:a',
          `${rung.audioKbps}k`,
          '-ac',
          '2',
          '-ar',
          '48000',
          '-af',
          'aresample=async=1',
        ]
      : []),
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    '-sn',
    '-dn',
    '-max_muxing_queue_size',
    '1024',
    '-movflags',
    '+faststart',
    '-f',
    'mp4',
    input.outputPath,
  ];
}

/** Maps an FFmpeg `-progress` line stream to elapsed output seconds. */
export function parseProgressLine(line: string): number | null {
  const match = /^out_time_(us|ms)=(\d+)$/.exec(line);
  if (!match) return null;
  return Number(match[2]) / 1_000_000;
}

export async function encodeRung(
  input: EncodeInput,
  ffmpeg: FfmpegConfig,
  hooks: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<void> {
  const args = buildEncodeArgs(input, ffmpeg);
  const result = await runProcess(ffmpeg.ffmpegPath, args, {
    timeoutMs: ffmpeg.timeoutMs,
    signal: hooks.signal,
    onStdoutLine: (line) => {
      const seconds = parseProgressLine(line);
      if (seconds !== null && input.durationSec > 0)
        hooks.onProgress?.(Math.min(seconds / input.durationSec, 1));
    },
  });

  if (result.timedOut) {
    throw new TransientProcessingError(
      `ffmpeg timed out while encoding ${path.basename(input.outputPath)}`,
    );
  }
  if (result.signal) {
    // SIGKILL is most commonly the OOM killer.
    throw new TransientProcessingError(
      `ffmpeg was killed by ${result.signal} (possible out-of-memory)`,
    );
  }
  if (result.exitCode !== 0) {
    const tail = result.stderr.trim().slice(-800);
    if (/No space left on device/i.test(tail)) {
      throw new TransientProcessingError('No space left on device while encoding', {
        cause: new Error(tail),
      });
    }
    if (looksLikeCorruptInput(tail)) {
      throw new PermanentProcessingError(
        FailureReason.CORRUPT_MEDIA,
        'The video could not be processed; the file appears to be corrupted.',
        { cause: new Error(tail) },
      );
    }
    throw new TransientProcessingError(`ffmpeg exited with code ${result.exitCode}: ${tail}`);
  }
}
