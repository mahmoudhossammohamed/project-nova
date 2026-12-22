import { createHmac, timingSafeEqual } from 'node:crypto';
import { InvalidStorageKeyError } from './errors';
import { assertStorageKey, assertStoragePrefix } from './keys';
import { normalizeContentType } from './content-types';

/**
 * Pure signing helpers for the `local` provider's URL scheme. The API controller for
 * `PUT /storage/local/*` and `GET /media/*` only needs `verifyLocalRequest`.
 *
 * Signature = hex(HMAC-SHA256(secret, canonical)), canonical being newline separated:
 *   nova-local-v1 · METHOD · scope · exp · contentType · maxBytes
 * where scope is `key:<key>` (single object) or `prefix:<prefix/>` (every object under a prefix).
 * Upload tokens (PUT) bind the Content-Type header and a maximum body size (`max` query param);
 * read tokens (GET/HEAD) bind the key or prefix. Expiry (`exp`, unix seconds) is always signed.
 */
const VERSION = 'nova-local-v1';
export const LOCAL_MAX_TOKEN_TTL_SECONDS = 7 * 24 * 3600;
const HEX_SIGNATURE = /^[0-9a-f]{64}$/;

export type LocalTokenMethod = 'GET' | 'PUT';

export type LocalTokenClaims =
  | { method: 'GET'; key: string; exp: number }
  | { method: 'GET'; prefix: string; exp: number }
  | { method: 'PUT'; key: string; exp: number; contentType: string; maxBytes: number };

function canonicalize(claims: LocalTokenClaims): string {
  let scope: string;
  if ('prefix' in claims) {
    assertStoragePrefix(claims.prefix);
    scope = `prefix:${claims.prefix}`;
  } else {
    assertStorageKey(claims.key);
    scope = `key:${claims.key}`;
  }
  if (!Number.isSafeInteger(claims.exp) || claims.exp <= 0) {
    throw new InvalidStorageKeyError('token expiry must be a positive unix timestamp');
  }
  const put = claims.method === 'PUT' ? claims : undefined;
  if (put && (!Number.isSafeInteger(put.maxBytes) || put.maxBytes <= 0)) {
    throw new InvalidStorageKeyError('maxBytes must be a positive integer');
  }
  return [
    VERSION,
    claims.method,
    scope,
    String(claims.exp),
    put ? normalizeContentType(put.contentType) : '',
    put ? String(put.maxBytes) : '',
  ].join('\n');
}

export function signLocalToken(claims: LocalTokenClaims, secret: string): string {
  if (!secret) throw new Error('signing secret must not be empty');
  return createHmac('sha256', secret).update(canonicalize(claims)).digest('hex');
}

/** Constant-time signature check for fully specified claims (does not look at the clock). */
export function verifyLocalToken(
  claims: LocalTokenClaims,
  signature: string,
  secret: string,
): boolean {
  if (typeof signature !== 'string' || !HEX_SIGNATURE.test(signature)) return false;
  let expected: string;
  try {
    expected = signLocalToken(claims, secret);
  } catch {
    return false;
  }
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'));
}

/** Query string (without leading "?") carrying the token: `exp`, `max` (uploads), `prefix`, `sig`. */
export function buildLocalTokenQuery(claims: LocalTokenClaims, secret: string): string {
  const params = new URLSearchParams();
  params.set('exp', String(claims.exp));
  if (claims.method === 'PUT') params.set('max', String(claims.maxBytes));
  if ('prefix' in claims) params.set('prefix', claims.prefix);
  params.set('sig', signLocalToken(claims, secret));
  return params.toString();
}

export type LocalVerifyFailure =
  | 'missing-token'
  | 'malformed-token'
  | 'invalid-key'
  | 'method-not-allowed'
  | 'method-mismatch'
  | 'bad-signature'
  | 'expired'
  | 'prefix-mismatch';

export type LocalVerifyResult =
  | {
      ok: true;
      kind: 'upload';
      expiresAt: Date;
      contentType: string;
      /** Largest body the holder may upload; enforce it while streaming. */
      maxBytes: number;
    }
  | { ok: true; kind: 'object'; expiresAt: Date }
  | { ok: true; kind: 'prefix'; expiresAt: Date; prefix: string }
  | { ok: false; reason: LocalVerifyFailure };

export interface LocalRequestToVerify {
  /** HTTP method of the incoming request (`HEAD` is treated like `GET`). */
  method: string;
  /** Storage key taken from the URL path (already URL-decoded). */
  key: string;
  /** Parsed query string (`req.query`); array values are rejected as malformed. */
  query: Record<string, unknown>;
  secret: string;
  /** Request `Content-Type` header; required for uploads. */
  contentType?: string;
  /** Clock override for tests (ms since epoch or Date). */
  now?: number | Date;
}

const fail = (reason: LocalVerifyFailure): LocalVerifyResult => ({ ok: false, reason });

function singleString(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : null;
}

function parsePositiveInt(raw: string | undefined | null): number | null {
  if (!raw || !/^[0-9]{1,16}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Validates a signed request to the local storage routes. Order of checks: method → token shape →
 * signature (constant time) → expiry → prefix containment. Failure reasons are safe to log but the
 * HTTP layer should answer every failure with the same 403 so tokens cannot be probed.
 */
export function verifyLocalRequest(input: LocalRequestToVerify): LocalVerifyResult {
  const method = input.method.toUpperCase() === 'HEAD' ? 'GET' : input.method.toUpperCase();
  if (method !== 'GET' && method !== 'PUT') return fail('method-not-allowed');

  try {
    assertStorageKey(input.key);
  } catch {
    return fail('invalid-key');
  }

  const expRaw = singleString(input.query.exp);
  const sig = singleString(input.query.sig);
  const prefix = singleString(input.query.prefix);
  const maxRaw = singleString(input.query.max);
  if (expRaw === undefined || sig === undefined) return fail('missing-token');
  if (expRaw === null || sig === null || prefix === null || maxRaw === null) {
    return fail('malformed-token');
  }
  const exp = parsePositiveInt(expRaw);
  if (exp === null || !HEX_SIGNATURE.test(sig)) return fail('malformed-token');

  const nowMs = input.now instanceof Date ? input.now.getTime() : (input.now ?? Date.now());
  const expiresAt = new Date(exp * 1000);
  const isExpired = nowMs >= exp * 1000;

  if (method === 'PUT') {
    const maxBytes = parsePositiveInt(maxRaw);
    if (maxBytes === null || prefix !== undefined) return fail('malformed-token');
    const contentType = normalizeContentType(input.contentType);
    const putClaims: LocalTokenClaims = {
      method: 'PUT',
      key: input.key,
      exp,
      contentType,
      maxBytes,
    };
    if (!verifyLocalToken(putClaims, sig, input.secret)) {
      // a read token replayed against an upload route is reported distinctly for diagnostics
      const asRead = verifyLocalToken({ method: 'GET', key: input.key, exp }, sig, input.secret);
      return fail(asRead ? 'method-mismatch' : 'bad-signature');
    }
    if (isExpired) return fail('expired');
    return { ok: true, kind: 'upload', expiresAt, contentType, maxBytes };
  }

  if (maxRaw !== undefined) return fail('malformed-token');
  if (prefix !== undefined) {
    try {
      assertStoragePrefix(prefix);
    } catch {
      return fail('malformed-token');
    }
  }

  // The signed scope (prefix or key) is part of the claims, so the signature is always verified
  // before the request is classified as a prefix or object read.
  const readClaims: LocalTokenClaims =
    prefix === undefined ? { method: 'GET', key: input.key, exp } : { method: 'GET', prefix, exp };
  if (!verifyLocalToken(readClaims, sig, input.secret)) return fail('bad-signature');
  if (isExpired) return fail('expired');
  if ('key' in readClaims) return { ok: true, kind: 'object', expiresAt };
  // `key` has been validated, so no `..`/empty segments can escape the prefix after startsWith
  if (!input.key.startsWith(readClaims.prefix)) return fail('prefix-mismatch');
  return { ok: true, kind: 'prefix', expiresAt, prefix: readClaims.prefix };
}

const URI_ATTRIBUTE = /URI="([^"]*)"/g;

function isRelativeUri(uri: string): boolean {
  return uri.length > 0 && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(uri) && !uri.startsWith('//');
}

function withQuery(uri: string, query: string): string {
  if (!isRelativeUri(uri)) return uri;
  const hashAt = uri.indexOf('#');
  const base = hashAt === -1 ? uri : uri.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : uri.slice(hashAt);
  return `${base}${base.includes('?') ? '&' : '?'}${query}${hash}`;
}

/**
 * HTTP clients drop the query string when resolving relative playlist URIs, so a prefix token in
 * `?exp&sig&prefix` would not reach the segments. When serving an `.m3u8` for a prefix token, run
 * it through this function: every relative URI (segment lines, `URI="…"` attributes of EXT-X-MAP,
 * EXT-X-KEY, EXT-X-MEDIA, …) gets the same query appended; absolute URLs are left untouched.
 */
export function appendQueryToPlaylist(playlist: string, query: string): string {
  const q = query.replace(/^\?/, '');
  if (!q) return playlist;
  return playlist
    .split(/\r?\n/)
    .map((line) => {
      if (line.startsWith('#')) {
        return line.replace(URI_ATTRIBUTE, (_m, uri: string) => `URI="${withQuery(uri, q)}"`);
      }
      return line.trim() === '' ? line : withQuery(line.trim(), q);
    })
    .join('\n');
}
