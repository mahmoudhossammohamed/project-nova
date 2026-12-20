import { Transform, type TransformCallback } from 'node:stream';
import { PayloadTooLargeError } from './errors';

/** Counts bytes and fails the pipeline with `PayloadTooLargeError` once `maxBytes` is exceeded. */
export class SizeLimitTransform extends Transform {
  private seen = 0;

  constructor(private readonly maxBytes: number) {
    super();
  }

  get bytes(): number {
    return this.seen;
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, cb: TransformCallback): void {
    this.seen += chunk.length;
    if (this.seen > this.maxBytes) {
      cb(new PayloadTooLargeError(this.maxBytes));
      return;
    }
    cb(null, chunk);
  }
}

export function assertValidMaxBytes(maxBytes: number | undefined): void {
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)) {
    throw new RangeError('maxBytes must be a positive integer');
  }
}

export function assertValidExpiry(expiresInSeconds: number, maxSeconds: number): void {
  if (
    !Number.isFinite(expiresInSeconds) ||
    expiresInSeconds <= 0 ||
    expiresInSeconds > maxSeconds
  ) {
    throw new RangeError(`expiresInSeconds must be between 1 and ${maxSeconds}`);
  }
}

export function assertValidRange(start: number, endInclusive: number | undefined): void {
  if (!Number.isSafeInteger(start) || start < 0) throw new RangeError('range start must be >= 0');
  if (endInclusive !== undefined && (!Number.isSafeInteger(endInclusive) || endInclusive < start)) {
    throw new RangeError('range end must be >= start');
  }
}

/** Upper bound for `readRange` (magic-byte sniffing needs a few KiB; guard against misuse). */
export const MAX_READ_RANGE_BYTES = 32 * 1024 * 1024;
