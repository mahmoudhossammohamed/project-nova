// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { replaceCookie } from './cookies';
import { buildCsp, generateNonce } from './csp';
import { isSameOriginRequest } from './csrf';
import { SlidingWindowLimiter } from './rate-limit';
import { sanitizeReturnTo } from './return-to';

describe('isSameOriginRequest (CSRF)', () => {
  const base = { method: 'POST', host: 'admin.example.com', origin: null as string | null };

  it('always allows safe methods', () => {
    expect(isSameOriginRequest({ ...base, method: 'GET', origin: 'https://evil.test' })).toBe(true);
  });

  it('accepts a matching Origin', () => {
    expect(isSameOriginRequest({ ...base, origin: 'https://admin.example.com' })).toBe(true);
  });

  it('rejects cross-site, malformed and opaque origins', () => {
    expect(isSameOriginRequest({ ...base, origin: 'https://evil.test' })).toBe(false);
    expect(isSameOriginRequest({ ...base, origin: 'https://admin.example.com.evil.test' })).toBe(
      false,
    );
    expect(isSameOriginRequest({ ...base, origin: 'null' })).toBe(false);
    expect(isSameOriginRequest({ ...base, origin: 'garbage' })).toBe(false);
  });

  it('without Origin only accepts proven same-origin fetches', () => {
    expect(isSameOriginRequest({ ...base, secFetchSite: 'same-origin' })).toBe(true);
    expect(isSameOriginRequest({ ...base, secFetchSite: 'cross-site' })).toBe(false);
    expect(isSameOriginRequest(base)).toBe(false);
  });

  it('honours forwarded and explicitly allowed hosts', () => {
    expect(
      isSameOriginRequest({
        ...base,
        host: 'internal:3000',
        forwardedHost: 'admin.example.com',
        origin: 'https://admin.example.com',
      }),
    ).toBe(true);
    expect(
      isSameOriginRequest({
        ...base,
        origin: 'https://ops.example.com',
        allowedHosts: ['ops.example.com'],
      }),
    ).toBe(true);
  });
});

describe('sanitizeReturnTo', () => {
  it('keeps same-site relative paths including the query', () => {
    expect(sanitizeReturnTo('/users?page=2&q=a')).toBe('/users?page=2&q=a');
  });

  it.each([
    '//evil.test',
    '/\\evil.test',
    'https://evil.test',
    'javascript:alert(1)',
    '/a\nb',
    '',
    null,
    undefined,
  ])('falls back for %j', (value) => {
    expect(sanitizeReturnTo(value as string | null | undefined)).toBe('/');
  });

  it('never redirects back into auth or API routes', () => {
    expect(sanitizeReturnTo('/login?x=1')).toBe('/');
    expect(sanitizeReturnTo('/session/end')).toBe('/');
    expect(sanitizeReturnTo('/api/health')).toBe('/');
    expect(sanitizeReturnTo('/loginx')).toBe('/loginx');
  });

  it('rejects overly long values', () => {
    expect(sanitizeReturnTo(`/${'a'.repeat(600)}`)).toBe('/');
  });
});

describe('buildCsp', () => {
  const opts = { nonce: 'abc123', connectOrigins: ['http://api.test', 'http://api.test'] };

  it('is strict in production', () => {
    const csp = buildCsp({ ...opts, isDev: false });
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp.match(/http:\/\/api\.test/g)).toHaveLength(3); // img, media, connect – deduplicated
  });

  it('only relaxes eval and websockets in development', () => {
    const csp = buildCsp({ ...opts, isDev: true });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain('ws:');
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('generates unique base64 nonces', () => {
    const a = generateNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(generateNonce()).not.toBe(a);
  });
});

describe('SlidingWindowLimiter', () => {
  it('blocks after the limit within the window and recovers afterwards', () => {
    const limiter = new SlidingWindowLimiter(2, 1000);
    expect(limiter.attempt('ip', 0)).toBe(true);
    expect(limiter.attempt('ip', 10)).toBe(true);
    expect(limiter.attempt('ip', 20)).toBe(false);
    expect(limiter.attempt('other', 20)).toBe(true);
    expect(limiter.attempt('ip', 1500)).toBe(true);
  });

  it('can be reset per key', () => {
    const limiter = new SlidingWindowLimiter(1, 1000);
    limiter.attempt('ip', 0);
    limiter.reset('ip');
    expect(limiter.attempt('ip', 1)).toBe(true);
  });
});

describe('replaceCookie', () => {
  it('replaces or appends the named cookie only', () => {
    expect(replaceCookie('a=1; s=old; b=2', 's', 'new')).toBe('a=1; b=2; s=new');
    expect(replaceCookie(null, 's', 'v')).toBe('s=v');
    expect(replaceCookie('a=1; s=old', 's', null)).toBe('a=1');
  });
});
