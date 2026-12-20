import { ApiException } from '../errors/api-exception';
import { decodeCursor, decodeKeysetCursor, encodeCursor, encodeKeysetCursor } from './cursor';

function catchError(fn: () => unknown): ApiException {
  try {
    fn();
  } catch (error) {
    return error as ApiException;
  }
  throw new Error('expected function to throw');
}

describe('cursor codec', () => {
  it('round-trips an arbitrary payload as opaque base64url', () => {
    const cursor = encodeCursor({ a: 1, b: 'x' });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor, (value) => value as { a: number; b: string })).toEqual({
      a: 1,
      b: 'x',
    });
  });

  it('round-trips a keyset position with millisecond precision', () => {
    const time = new Date('2026-05-01T10:20:30.123Z');
    const decoded = decodeKeysetCursor(encodeKeysetCursor({ time, id: 'clx123' }));
    expect(decoded.time.toISOString()).toBe(time.toISOString());
    expect(decoded.id).toBe('clx123');
  });

  it.each([
    ['empty string', ''],
    ['not base64url', 'not a cursor!'],
    ['base64url but not JSON', Buffer.from('hello').toString('base64url')],
    ['JSON of the wrong shape', encodeCursor({ t: 'x', i: 5 })],
    ['JSON null', encodeCursor(null)],
    ['negative-infinity-like timestamp', encodeCursor({ t: 1e300, i: 'abc' })],
    ['empty id', encodeCursor({ t: 1, i: '' })],
    ['oversized', 'a'.repeat(600)],
  ])('rejects %s with 400 VALIDATION_FAILED', (_label, raw) => {
    const error = catchError(() => decodeKeysetCursor(raw));
    expect(error).toBeInstanceOf(ApiException);
    expect(error.getStatus()).toBe(400);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.details).toEqual([{ field: 'cursor', message: expect.any(String) }]);
  });
});
