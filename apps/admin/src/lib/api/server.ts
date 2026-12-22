import 'server-only';
import { headers } from 'next/headers';
import { redirect, unstable_rethrow } from 'next/navigation';
import { REQUEST_PATH_HEADER } from '../auth/guards';
import { createCookieSessionStore } from '../auth/cookie-store';
import { getEnv } from '../env';
import { getLocale } from '../../i18n/server';
import { sanitizeReturnTo } from '../security/return-to';
import { MFA_ENROLLMENT_HREF, SECURITY_PAGE, isMfaEnrollmentRequired } from '../security/mfa';
import { createAdminApi, type AdminApi } from './admin-api';
import { ApiClient } from './client';
import {
  ApiError,
  SessionExpiredError,
  SessionRefreshRequiredError,
  toErrorView,
  type ApiErrorView,
} from './errors';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Builds the server-side API client for the current request (session cookie, locale, request id). */
export async function getAdminApi(): Promise<AdminApi> {
  const env = getEnv();
  const [store, locale, h] = await Promise.all([
    createCookieSessionStore(),
    getLocale(),
    headers(),
  ]);
  return createAdminApi(
    new ApiClient({
      baseUrl: env.apiBaseUrl,
      store,
      language: locale,
      requestId: h.get(REQUEST_ID_HEADER) ?? undefined,
    }),
  );
}

export type Loaded<T> = { ok: true; data: T } | { ok: false; error: ApiErrorView };

/**
 * Runs a page data loader. API failures become a serialisable error view the page renders with a
 * retry button; session problems redirect; 404 can be turned into `notFound()` by the caller.
 */
export async function load<T>(fn: (api: AdminApi) => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await fn(await getAdminApi()) };
  } catch (error) {
    if (error instanceof SessionRefreshRequiredError) {
      const path = sanitizeReturnTo((await headers()).get(REQUEST_PATH_HEADER));
      redirect(`/session/refresh?returnTo=${encodeURIComponent(path)}`);
    }
    if (error instanceof SessionExpiredError) redirect('/session/end?reason=expired');
    if (error instanceof ApiError && isMfaEnrollmentRequired(error)) {
      // Staff without a second factor can only reach the security page; send them there to enrol.
      const path = (await headers()).get(REQUEST_PATH_HEADER) ?? '';
      if (!path.startsWith(SECURITY_PAGE)) redirect(MFA_ENROLLMENT_HREF);
    }
    if (error instanceof ApiError) return { ok: false, error: toErrorView(error) };
    unstable_rethrow(error);
    console.error('[admin] unexpected error while loading data', error);
    return {
      ok: false,
      error: { status: 500, code: 'INTERNAL_ERROR', message: 'Unexpected error' },
    };
  }
}
