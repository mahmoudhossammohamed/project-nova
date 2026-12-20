import { EncryptJWT, jwtDecrypt } from 'jose';
import { z } from 'zod';
import { USER_ROLES } from '@nova/shared-contracts';

const ISSUER = 'nova-admin';
const AUDIENCE = 'nova-admin-session';
/** Re-issue the cookie (sliding idle window) at most this often. */
export const TOUCH_INTERVAL_MS = 60_000;

export const sessionSchema = z.object({
  v: z.literal(1),
  sid: z.string().min(8),
  user: z.object({
    id: z.string().min(1),
    username: z.string(),
    displayName: z.string().nullable(),
    email: z.string(),
    role: z.enum(USER_ROLES),
  }),
  accessToken: z.string().min(1),
  /** epoch ms */
  accessExpiresAt: z.number(),
  refreshToken: z.string().min(1),
  createdAt: z.number(),
  lastActivityAt: z.number(),
});

export type SessionData = z.infer<typeof sessionSchema>;
export type SessionUser = SessionData['user'];

export function sessionCookieName(secure: boolean): string {
  // `__Host-` forces Secure + Path=/ + no Domain; only usable over HTTPS.
  return secure ? '__Host-nova_admin_session' : 'nova_admin_session';
}

const keyCache = new Map<string, Promise<Uint8Array>>();

function deriveKey(secret: string): Promise<Uint8Array> {
  let key = keyCache.get(secret);
  if (!key) {
    key = (async () => {
      const enc = new TextEncoder();
      const material = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, [
        'deriveBits',
      ]);
      const bits = await crypto.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: enc.encode('nova-admin-session-v1'),
          info: enc.encode('cookie-encryption'),
        },
        material,
        256,
      );
      return new Uint8Array(bits);
    })();
    keyCache.set(secret, key);
  }
  return key;
}

export interface EncryptOptions {
  secret: string;
  maxSessionMs: number;
  now?: number;
}

/** Encrypted (JWE, dir + A256GCM) and integrity-protected cookie value. The absolute expiry is signed in. */
export async function encryptSession(data: SessionData, opts: EncryptOptions): Promise<string> {
  const now = opts.now ?? Date.now();
  const absoluteExpiry = Math.floor((data.createdAt + opts.maxSessionMs) / 1000);
  return new EncryptJWT({ session: data })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(now / 1000))
    .setExpirationTime(absoluteExpiry)
    .encrypt(await deriveKey(opts.secret));
}

/** Returns `null` for anything invalid: tampered, wrong key, expired, malformed. Never throws. */
export async function decryptSession(
  token: string | undefined | null,
  secret: string,
  now = Date.now(),
): Promise<SessionData | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtDecrypt(token, await deriveKey(secret), {
      issuer: ISSUER,
      audience: AUDIENCE,
      keyManagementAlgorithms: ['dir'],
      contentEncryptionAlgorithms: ['A256GCM'],
      currentDate: new Date(now),
    });
    const parsed = sessionSchema.safeParse(payload.session);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export type SessionState = 'valid' | 'idle' | 'expired';

export function evaluateSession(
  data: SessionData,
  limits: { idleTimeoutMs: number; maxSessionMs: number },
  now = Date.now(),
): SessionState {
  if (now - data.createdAt >= limits.maxSessionMs) return 'expired';
  if (now - data.lastActivityAt >= limits.idleTimeoutMs) return 'idle';
  return 'valid';
}

export function cookieMaxAgeSeconds(
  data: SessionData,
  maxSessionMs: number,
  now = Date.now(),
): number {
  return Math.max(1, Math.floor((data.createdAt + maxSessionMs - now) / 1000));
}

export function secondsUntilAccessExpiry(data: SessionData, now = Date.now()): number {
  return Math.floor((data.accessExpiresAt - now) / 1000);
}

export interface CookieAttributes {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
}

export function sessionCookieAttributes(
  data: SessionData,
  env: { cookieSecure: boolean; maxSessionMs: number },
  now = Date.now(),
): CookieAttributes {
  return {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: cookieMaxAgeSeconds(data, env.maxSessionMs, now),
  };
}

/** Attributes for deleting the cookie (must match Secure/Path or `__Host-` cookies are not cleared). */
export function expiredCookieAttributes(env: { cookieSecure: boolean }) {
  return {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
  };
}
