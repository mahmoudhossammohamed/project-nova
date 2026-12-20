/**
 * Machine-readable reasons for permanent failures. They are logged and reflected in the human readable
 * `error` string reported to the API (the API stores only that string).
 */
export const FailureReason = {
  SOURCE_EMPTY: 'SOURCE_EMPTY',
  SOURCE_TOO_LARGE: 'SOURCE_TOO_LARGE',
  UNSUPPORTED_FORMAT: 'UNSUPPORTED_FORMAT',
  NOT_A_VIDEO: 'NOT_A_VIDEO',
  NO_VIDEO_STREAM: 'NO_VIDEO_STREAM',
  CORRUPT_MEDIA: 'CORRUPT_MEDIA',
  UNSUPPORTED_CODEC: 'UNSUPPORTED_CODEC',
  DURATION_UNKNOWN: 'DURATION_UNKNOWN',
  TOO_SHORT: 'TOO_SHORT',
  TOO_LONG: 'TOO_LONG',
  INVALID_DIMENSIONS: 'INVALID_DIMENSIONS',
  INVALID_TRIM: 'INVALID_TRIM',
  INVALID_IMAGE: 'INVALID_IMAGE',
} as const;
export type FailureReason = (typeof FailureReason)[keyof typeof FailureReason];

/**
 * The input can never be processed (bad file, invalid parameters). Reported as `FAILED` and the job
 * finishes successfully – retrying would give the same result.
 */
export class PermanentProcessingError extends Error {
  readonly reason: FailureReason;
  /** Safe to show to the uploader. */
  readonly userMessage: string;

  constructor(reason: FailureReason, userMessage: string, options?: { cause?: unknown }) {
    super(`${reason}: ${userMessage}`, options);
    this.name = 'PermanentProcessingError';
    this.reason = reason;
    this.userMessage = userMessage;
  }
}

/** Infrastructure problem (FFmpeg crash/OOM/timeout, storage or network failure): worth retrying. */
export class TransientProcessingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TransientProcessingError';
  }
}

export class AbortedError extends Error {
  constructor(message = 'Processing aborted') {
    super(message);
    this.name = 'AbortedError';
  }
}

export const isPermanent = (err: unknown): err is PermanentProcessingError =>
  err instanceof PermanentProcessingError;

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
