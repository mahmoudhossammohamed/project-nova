import { ApiException } from '../errors/api-exception';

const MAX_CURSOR_LENGTH = 512;

/** Encodes any JSON-serialisable payload into an opaque, URL-safe cursor (base64url JSON). */
export function encodeCursor(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Tamper-safe decoder: anything that is not valid base64url JSON accepted by `guard` throws
 * `400 VALIDATION_FAILED` (`details: [{ field: 'cursor', message }]`) instead of reaching the database.
 *
 * `guard` must narrow the parsed value (return `null`/`undefined`/`false` to reject).
 */
export function decodeCursor<T>(
  raw: string,
  guard: (value: unknown) => T | null | undefined | false,
): T {
  const invalid = () =>
    ApiException.validation([{ field: 'cursor', message: 'cursor is invalid' }], 'Invalid cursor');
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_CURSOR_LENGTH)
    throw invalid();
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  const value = guard(parsed);
  if (value === null || value === undefined || value === false) throw invalid();
  return value;
}

/** Position of a row in a `(timestamp, id)` ordering. */
export interface KeysetPosition {
  /** Timestamp of the row (epoch milliseconds in the cursor). */
  time: Date;
  id: string;
}

interface KeysetPayload {
  t: number;
  i: string;
}

export function encodeKeysetCursor(position: KeysetPosition): string {
  return encodeCursor({ t: position.time.getTime(), i: position.id } satisfies KeysetPayload);
}

export function decodeKeysetCursor(raw: string): KeysetPosition {
  return decodeCursor(raw, (value) => {
    if (typeof value !== 'object' || value === null) return null;
    const { t, i } = value as Partial<KeysetPayload>;
    if (
      typeof t !== 'number' ||
      !Number.isFinite(t) ||
      typeof i !== 'string' ||
      i.length === 0 ||
      i.length > 64
    ) {
      return null;
    }
    const time = new Date(t);
    return Number.isNaN(time.getTime()) ? null : { time, id: i };
  });
}
