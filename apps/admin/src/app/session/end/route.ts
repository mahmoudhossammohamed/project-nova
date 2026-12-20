import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getEnv } from '@/lib/env';
import { expiredCookieAttributes, sessionCookieName } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

const REASONS = new Set(['expired', 'idle', 'signed-out']);

/** Drops an unrecoverable session cookie (render code cannot) and sends the user to the login page. */
export async function GET(request: Request) {
  const env = getEnv();
  (await cookies()).set(sessionCookieName(env.cookieSecure), '', expiredCookieAttributes(env));
  const reason = new URL(request.url).searchParams.get('reason') ?? '';
  redirect(REASONS.has(reason) ? `/login?reason=${reason}` : '/login');
}
