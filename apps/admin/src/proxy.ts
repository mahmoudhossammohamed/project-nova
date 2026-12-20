import { NextResponse, type NextRequest } from 'next/server';
import { refreshSession } from '@/lib/api/refresh';
import { ApiError } from '@/lib/api/errors';
import {
  TOUCH_INTERVAL_MS,
  decryptSession,
  encryptSession,
  evaluateSession,
  expiredCookieAttributes,
  secondsUntilAccessExpiry,
  sessionCookieAttributes,
  sessionCookieName,
  type SessionData,
} from '@/lib/auth/session';
import { EnvError, apiOrigin, getEnv } from '@/lib/env';
import { buildCsp, generateNonce } from '@/lib/security/csp';
import { replaceCookie } from '@/lib/security/cookies';
import { isSameOriginRequest } from '@/lib/security/csrf';
import { sanitizeReturnTo } from '@/lib/security/return-to';

const PUBLIC_PATHS = ['/login', '/api/health', '/session/end'];
/** Refresh in the proxy (where cookies are writable) well before the access token expires. */
const REFRESH_SKEW_SECONDS = 60;
const REQUEST_ID = /^[A-Za-z0-9._-]{8,100}$/;

const isPublic = (pathname: string) =>
  PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * Request gate (Next 16 "proxy"): CSRF origin check, CSP nonce, authentication, idle/absolute session
 * expiry, proactive token rotation and activity tracking. Every server component and server action
 * re-checks the session itself – this is the first line, not the only one.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  let env;
  try {
    env = getEnv();
  } catch (error) {
    if (error instanceof EnvError) console.error('[admin] ' + error.message);
    return new NextResponse('Service misconfigured', { status: 500 });
  }

  const { pathname, search } = request.nextUrl;
  const incomingId = request.headers.get('x-request-id');
  const requestId = incomingId && REQUEST_ID.test(incomingId) ? incomingId : crypto.randomUUID();
  const isNavigation = request.method === 'GET' || request.method === 'HEAD';

  if (
    !isSameOriginRequest({
      method: request.method,
      origin: request.headers.get('origin'),
      host: request.headers.get('host'),
      forwardedHost: request.headers.get('x-forwarded-host'),
      secFetchSite: request.headers.get('sec-fetch-site'),
      allowedHosts: env.allowedHosts,
    })
  ) {
    return finish(new NextResponse('Forbidden', { status: 403 }), requestId, null);
  }

  const nonce = generateNonce();
  const csp = buildCsp({
    nonce,
    isDev: !env.isProduction,
    connectOrigins: [apiOrigin(env), ...env.mediaOrigins],
  });

  const cookieName = sessionCookieName(env.cookieSecure);
  const raw = request.cookies.get(cookieName)?.value;
  let session = await decryptSession(raw, env.sessionSecret);
  const state = session ? evaluateSession(session, env) : null;

  const headersOut = new Headers(request.headers);
  headersOut.set('x-nonce', nonce);
  headersOut.set('content-security-policy', csp);
  headersOut.set('x-request-id', requestId);
  headersOut.set('x-nova-path', sanitizeReturnTo(`${pathname}${search}`));

  const redirectTo = (target: string, clearCookie: boolean) => {
    const url = request.nextUrl.clone();
    const [path, query = ''] = target.split('?');
    url.pathname = path ?? '/';
    url.search = query ? `?${query}` : '';
    const res = NextResponse.redirect(url);
    if (clearCookie) res.cookies.set(cookieName, '', expiredCookieAttributes(env));
    return finish(res, requestId, csp);
  };

  const loginUrl = (reason?: string) => {
    const returnTo = isNavigation ? sanitizeReturnTo(`${pathname}${search}`) : '/';
    const params = new URLSearchParams();
    if (returnTo !== '/') params.set('returnTo', returnTo);
    if (reason) params.set('reason', reason);
    const q = params.toString();
    return `/login${q ? `?${q}` : ''}`;
  };

  if (pathname === '/api/health' || pathname.startsWith('/session/end')) {
    return passThrough(headersOut, requestId, csp);
  }

  if (!session || state !== 'valid') {
    if (isPublic(pathname)) {
      const res = passThrough(headersOut, requestId, csp);
      if (raw) res.cookies.set(cookieName, '', expiredCookieAttributes(env));
      return res;
    }
    if (!isNavigation) {
      // Server Actions cannot follow a redirect to HTML; the client reloads into the login flow.
      const res = finish(new NextResponse('Unauthorized', { status: 401 }), requestId, csp);
      if (raw) res.cookies.set(cookieName, '', expiredCookieAttributes(env));
      return res;
    }
    return redirectTo(loginUrl(state ?? undefined), Boolean(raw));
  }

  if (pathname === '/login' && isNavigation) {
    return redirectTo(sanitizeReturnTo(request.nextUrl.searchParams.get('returnTo')), false);
  }

  // Rotate tokens early so page renders (which cannot set cookies) always see a fresh token.
  let next: SessionData = session;
  let dirty = false;
  if (secondsUntilAccessExpiry(session) <= REFRESH_SKEW_SECONDS && isNavigation) {
    try {
      const refreshed = await refreshSession(session, { baseUrl: env.apiBaseUrl, requestId });
      if (!refreshed) return redirectTo(loginUrl('expired'), true);
      next = refreshed;
      dirty = true;
    } catch (error) {
      // API unreachable: keep the session; pages surface the outage with a retry.
      if (!(error instanceof ApiError)) throw error;
    }
  }

  const isPrefetch =
    request.headers.get('next-router-prefetch') !== null ||
    request.headers.get('purpose') === 'prefetch';
  if (isNavigation && !isPrefetch && Date.now() - next.lastActivityAt >= TOUCH_INTERVAL_MS) {
    next = { ...next, lastActivityAt: Date.now() };
    dirty = true;
  }

  let newValue: string | null = null;
  if (dirty) {
    newValue = await encryptSession(next, {
      secret: env.sessionSecret,
      maxSessionMs: env.maxSessionMs,
    });
    // Render and server actions of this very request must see the rotated cookie.
    headersOut.set('cookie', replaceCookie(request.headers.get('cookie'), cookieName, newValue));
    session = next;
  }

  const res = passThrough(headersOut, requestId, csp);
  if (newValue) res.cookies.set(cookieName, newValue, sessionCookieAttributes(next, env));
  return res;
}

function passThrough(headers: Headers, requestId: string, csp: string | null): NextResponse {
  return finish(NextResponse.next({ request: { headers } }), requestId, csp);
}

function finish(res: NextResponse, requestId: string, csp: string | null): NextResponse {
  res.headers.set('x-request-id', requestId);
  res.headers.set('Cache-Control', 'no-store');
  if (csp) res.headers.set('Content-Security-Policy', csp);
  return res;
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
