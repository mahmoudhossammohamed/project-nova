// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { makeSession, NOW, TEST_SECRET } from '@/test/factories';
import {
  cookieMaxAgeSeconds,
  decryptSession,
  encryptSession,
  evaluateSession,
  expiredCookieAttributes,
  secondsUntilAccessExpiry,
  sessionCookieAttributes,
  sessionCookieName,
} from './session';

const DAY = 24 * 60 * 60_000;
const opts = { secret: TEST_SECRET, maxSessionMs: DAY, now: NOW };

describe('session cookie crypto', () => {
  it('round-trips the session', async () => {
    const session = makeSession();
    const token = await encryptSession(session, opts);
    expect(await decryptSession(token, TEST_SECRET, NOW + 1000)).toEqual(session);
  });

  it('does not expose tokens or identity in the cookie value', async () => {
    const token = await encryptSession(makeSession(), opts);
    const decoded = Buffer.from(token.split('.').join(''), 'base64url').toString('latin1');
    expect(token).not.toContain('access-1');
    expect(decoded).not.toContain('refresh-1');
    expect(decoded).not.toContain('mod@example.com');
  });

  it('rejects a tampered cookie', async () => {
    const token = await encryptSession(makeSession(), opts);
    const parts = token.split('.');
    const cipher = parts[3] ?? '';
    parts[3] = `${cipher.slice(0, -2)}${cipher.endsWith('AA') ? 'BB' : 'AA'}`;
    expect(await decryptSession(parts.join('.'), TEST_SECRET, NOW)).toBeNull();
    expect(await decryptSession(`${token}x`, TEST_SECRET, NOW)).toBeNull();
  });

  it('rejects a cookie encrypted with another secret', async () => {
    const token = await encryptSession(makeSession(), opts);
    expect(await decryptSession(token, `${TEST_SECRET}-other`, NOW)).toBeNull();
  });

  it('rejects garbage and empty values without throwing', async () => {
    expect(await decryptSession('not-a-jwe', TEST_SECRET)).toBeNull();
    expect(await decryptSession('', TEST_SECRET)).toBeNull();
    expect(await decryptSession(undefined, TEST_SECRET)).toBeNull();
  });

  it('rejects once the absolute lifetime has passed', async () => {
    const token = await encryptSession(makeSession(), opts);
    expect(await decryptSession(token, TEST_SECRET, NOW + DAY - 5_000)).not.toBeNull();
    expect(await decryptSession(token, TEST_SECRET, NOW + DAY + 5_000)).toBeNull();
  });

  it('rejects payloads with an unknown role', async () => {
    const bad = makeSession();
    (bad.user as { role: string }).role = 'OWNER';
    const token = await encryptSession(bad, opts);
    expect(await decryptSession(token, TEST_SECRET, NOW)).toBeNull();
  });
});

describe('session state', () => {
  const limits = { idleTimeoutMs: 30 * 60_000, maxSessionMs: DAY };

  it('is valid within both windows', () => {
    expect(evaluateSession(makeSession(), limits, NOW + 60_000)).toBe('valid');
  });

  it('is idle after the idle timeout', () => {
    expect(evaluateSession(makeSession(), limits, NOW + 31 * 60_000)).toBe('idle');
  });

  it('is expired after the absolute lifetime, even if recently active', () => {
    const s = makeSession({ lastActivityAt: NOW + DAY });
    expect(evaluateSession(s, limits, NOW + DAY + 1000)).toBe('expired');
  });

  it('computes cookie attributes', () => {
    const s = makeSession();
    expect(sessionCookieAttributes(s, { cookieSecure: true, maxSessionMs: DAY }, NOW)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 86_400,
    });
    expect(expiredCookieAttributes({ cookieSecure: false })).toMatchObject({
      maxAge: 0,
      secure: false,
    });
    expect(cookieMaxAgeSeconds(s, DAY, NOW + 2 * DAY)).toBe(1);
  });

  it('uses the __Host- prefix only for secure cookies', () => {
    expect(sessionCookieName(true)).toBe('__Host-nova_admin_session');
    expect(sessionCookieName(false)).toBe('nova_admin_session');
  });

  it('reports seconds until the access token expires', () => {
    expect(secondsUntilAccessExpiry(makeSession(), NOW)).toBe(900);
  });
});
