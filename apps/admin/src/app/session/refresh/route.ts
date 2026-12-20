import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ApiError } from '@/lib/api/errors';
import { refreshSession } from '@/lib/api/refresh';
import { createCookieSessionStore } from '@/lib/auth/cookie-store';
import { getEnv } from '@/lib/env';
import { sanitizeReturnTo } from '@/lib/security/return-to';

export const dynamic = 'force-dynamic';

const LOOP_GUARD = 'nova_admin_refresh_try';
const UNAVAILABLE_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Service unavailable</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>Service temporarily unavailable</h1><p>The administration API could not be reached. Your session is still active.</p><p><a href="/">Try again</a></p></body></html>`;

/**
 * Fallback for the rare case where a token expired while a page was rendering (server components cannot
 * write cookies): rotate the tokens here, persist the cookie, and send the user back.
 */
export async function GET(request: Request) {
  const env = getEnv();
  const returnTo = sanitizeReturnTo(new URL(request.url).searchParams.get('returnTo'));
  const jar = await cookies();

  if (jar.get(LOOP_GUARD)) redirect('/session/end?reason=expired');

  const store = await createCookieSessionStore();
  const session = await store.get();
  if (!session) redirect('/session/end?reason=expired');

  let next;
  try {
    next = await refreshSession(session, { baseUrl: env.apiBaseUrl });
  } catch (error) {
    if (error instanceof ApiError) {
      return new Response(UNAVAILABLE_PAGE, {
        status: 503,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    throw error;
  }
  if (!next) redirect('/session/end?reason=expired');

  await store.save(next);
  jar.set(LOOP_GUARD, '1', {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'lax',
    path: '/session',
    maxAge: 15,
  });
  redirect(returnTo);
}
