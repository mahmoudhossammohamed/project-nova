import 'server-only';
import { cookies } from 'next/headers';
import type { SessionStore } from '../api/client';
import { getEnv } from '../env';
import {
  decryptSession,
  encryptSession,
  evaluateSession,
  expiredCookieAttributes,
  sessionCookieAttributes,
  sessionCookieName,
  type SessionData,
} from './session';

/** `SessionStore` backed by the encrypted httpOnly cookie of the current request (Next `cookies()`). */
export async function createCookieSessionStore(): Promise<SessionStore> {
  const env = getEnv();
  const jar = await cookies();
  const name = sessionCookieName(env.cookieSecure);
  let current: SessionData | null | undefined;
  let writable: boolean | undefined;

  const write = async (session: SessionData) => {
    const value = await encryptSession(session, {
      secret: env.sessionSecret,
      maxSessionMs: env.maxSessionMs,
    });
    jar.set(name, value, sessionCookieAttributes(session, env));
  };

  const get = async (): Promise<SessionData | null> => {
    if (current === undefined) {
      const decoded = await decryptSession(jar.get(name)?.value, env.sessionSecret);
      current = decoded && evaluateSession(decoded, env) === 'valid' ? decoded : null;
    }
    return current;
  };

  return {
    get,
    async save(session) {
      await write(session);
      current = session;
    },
    async clear() {
      jar.set(name, '', expiredCookieAttributes(env));
      current = null;
    },
    async canPersist() {
      if (writable !== undefined) return writable;
      const existing = await get();
      if (!existing) return (writable = false);
      try {
        // Rewriting the current value is a harmless probe: it throws while rendering a page.
        await write(existing);
        writable = true;
      } catch {
        writable = false;
      }
      return writable;
    },
  };
}

export async function readSessionFromCookies(): Promise<SessionData | null> {
  return (await (await createCookieSessionStore()).get()) ?? null;
}
