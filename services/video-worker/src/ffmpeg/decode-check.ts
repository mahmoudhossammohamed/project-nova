import { FailureReason, PermanentProcessingError, TransientProcessingError } from '../errors';
import { looksLikeCorruptInput } from './probe';
import { runProcess } from './run';
import type { FfmpegConfig } from '../config';

/** Arguments shared by every FFmpeg invocation: quiet, non-interactive, file-only inputs. */
export function baseFfmpegArgs(): string[] {
  return ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-protocol_whitelist', 'file'];
}

/**
 * Decodes the first frames of the video stream to prove the stream is decodable (ffprobe only reads
 * headers). Deeper corruption is caught while transcoding and classified there.
 */
export async function decodeCheck(
  file: string,
  streamIndex: number,
  ffmpeg: FfmpegConfig,
  signal?: AbortSignal,
  startSec = 0,
): Promise<void> {
  const args = [
    ...baseFfmpegArgs(),
    ...(startSec > 0 ? ['-ss', startSec.toFixed(3)] : []),
    '-i',
    file,
    '-map',
    `0:${streamIndex}`,
    '-frames:v',
    '8',
    '-f',
    'null',
    '-',
  ];
  const result = await runProcess(ffmpeg.ffmpegPath, args, {
    timeoutMs: Math.min(ffmpeg.timeoutMs, 120_000),
    signal,
  });
  if (result.timedOut || result.signal) {
    throw new TransientProcessingError(
      `ffmpeg decode check was terminated (${result.signal ?? 'timeout'})`,
    );
  }
  if (
    result.exitCode !== 0 ||
    /Error while decoding|Invalid data|corrupt|Missing reference/i.test(result.stderr)
  ) {
    if (
      result.exitCode !== 0 &&
      !looksLikeCorruptInput(result.stderr) &&
      result.stderr.trim() === ''
    ) {
      throw new TransientProcessingError(`ffmpeg decode check exited with ${result.exitCode}`);
    }
    throw new PermanentProcessingError(
      FailureReason.CORRUPT_MEDIA,
      'The video stream could not be decoded; the file appears to be corrupted.',
      { cause: new Error(result.stderr.trim().slice(-500)) },
    );
  }
}
