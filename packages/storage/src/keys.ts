import { assertSafeKey } from '@nova/shared-contracts';
import { InvalidStorageKeyError } from './errors';

const MAX_KEY_LENGTH = 1024;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Strict key validation used by every provider. Builds on the shared `assertSafeKey` (no leading
 * "/", ".." or backslashes) and additionally rejects empty and dot-leading segments (`a//b`,
 * `a/./b`, `.nova-tmp/x`), control characters, trailing slashes and over-long keys, so that a key
 * maps to exactly one filesystem path / S3 object and can never address provider-internal files.
 */
export function assertStorageKey(key: string): void {
  if (typeof key !== 'string') throw new InvalidStorageKeyError('key must be a string');
  try {
    assertSafeKey(key);
  } catch {
    throw new InvalidStorageKeyError('path traversal or illegal characters');
  }
  if (key.length > MAX_KEY_LENGTH) throw new InvalidStorageKeyError('key too long');
  if (CONTROL_CHARS.test(key)) throw new InvalidStorageKeyError('control characters');
  if (key.endsWith('/')) throw new InvalidStorageKeyError('key must not end with "/"');
  for (const segment of key.split('/')) {
    if (segment === '' || segment.startsWith('.')) {
      throw new InvalidStorageKeyError('empty or dot-leading path segment');
    }
  }
}

/** Prefixes must be safe keys followed by "/" so `videos/ab/` can never match `videos/abc/…`. */
export function assertStoragePrefix(prefix: string): void {
  if (typeof prefix !== 'string' || !prefix.endsWith('/') || prefix.length < 2) {
    throw new InvalidStorageKeyError('prefix must be a non-empty path ending with "/"');
  }
  assertStorageKey(prefix.slice(0, -1));
}

/** Percent-encodes each path segment of a key for use inside a URL path. */
export function encodeKeyPath(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

export function trimTrailingSlash(url: string): string {
  let end = url.length;
  while (end > 0 && url.charCodeAt(end - 1) === 0x2f) end -= 1;
  return url.slice(0, end);
}
