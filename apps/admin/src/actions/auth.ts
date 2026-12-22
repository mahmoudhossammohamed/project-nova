'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createCookieSessionStore } from '@/lib/auth/cookie-store';
import { authenticateStaff, revokeRemoteSession } from '@/lib/auth/login';
import {
  encryptSession,
  expiredCookieAttributes,
  sessionCookieAttributes,
  sessionCookieName,
} from '@/lib/auth/session';
import { getEnv } from '@/lib/env';
import { SlidingWindowLimiter } from '@/lib/security/rate-limit';
import { sanitizeReturnTo } from '@/lib/security/return-to';
import { loginSchema } from '@/lib/validation/schemas';

export interface LoginState {
  error?:
    'invalid' | 'rate_limited' | 'unavailable' | 'validation' | 'mfa_required' | 'mfa_invalid';
  fieldErrors?: Partial<Record<'identifier' | 'password' | 'mfaCode' | 'recoveryCode', string>>;
  identifier?: string;
  retryAfterSeconds?: number;
  /** The password was accepted and the account needs its second factor: render the code step. */
  mfa?: boolean;
}

// Best-effort brute force brake in front of the API's own limits (per instance).
const ipLimiter = new SlidingWindowLimiter(20, 10 * 60_000);
const identifierLimiter = new SlidingWindowLimiter(8, 15 * 60_000);

const FIELDS = ['identifier', 'password', 'mfaCode', 'recoveryCode'] as const;

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  // The second step posts the code (or recovery code) together with the credentials, which the form
  // asks for again: nothing is kept between the two requests.
  const secondStep = formData.has('mfaCode') || formData.has('recoveryCode');
  const parsed = loginSchema.safeParse({
    identifier: formData.get('identifier'),
    password: formData.get('password'),
    mfaCode: formData.get('mfaCode'),
    recoveryCode: formData.get('recoveryCode'),
  });
  const typedIdentifier = String(formData.get('identifier') ?? '').slice(0, 254);
  const missingCode =
    parsed.success && secondStep && !parsed.data.mfaCode && !parsed.data.recoveryCode;
  if (!parsed.success || missingCode) {
    const fieldErrors: LoginState['fieldErrors'] = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (
          FIELDS.includes(field as (typeof FIELDS)[number]) &&
          !fieldErrors[field as keyof typeof fieldErrors]
        ) {
          fieldErrors[field as (typeof FIELDS)[number]] = issue.message;
        }
      }
    } else {
      fieldErrors[formData.has('recoveryCode') ? 'recoveryCode' : 'mfaCode'] =
        'validation.required';
    }
    return {
      error: 'validation',
      fieldErrors,
      identifier: typedIdentifier,
      ...(secondStep ? { mfa: true } : {}),
    };
  }

  const h = await headers();
  const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown';
  const idKey = `id:${parsed.data.identifier.toLowerCase()}`;
  if (!ipLimiter.attempt(`ip:${ip}`) || !identifierLimiter.attempt(idKey)) {
    return {
      error: 'rate_limited',
      identifier: parsed.data.identifier,
      ...(secondStep ? { mfa: true } : {}),
    };
  }

  const env = getEnv();
  const result = await authenticateStaff({
    baseUrl: env.apiBaseUrl,
    identifier: parsed.data.identifier,
    password: parsed.data.password,
    mfaCode: parsed.data.mfaCode,
    recoveryCode: parsed.data.recoveryCode,
    requestId: h.get('x-request-id') ?? undefined,
  });
  if (!result.ok) {
    const needsSecondFactor =
      secondStep || result.reason === 'mfa_required' || result.reason === 'mfa_invalid';
    return {
      error: result.reason,
      identifier: parsed.data.identifier,
      ...(needsSecondFactor ? { mfa: true } : {}),
      ...(result.retryAfterSeconds ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
    };
  }

  identifierLimiter.reset(idKey);
  const value = await encryptSession(result.session, {
    secret: env.sessionSecret,
    maxSessionMs: env.maxSessionMs,
  });
  (await cookies()).set(
    sessionCookieName(env.cookieSecure),
    value,
    sessionCookieAttributes(result.session, env),
  );
  redirect(sanitizeReturnTo(String(formData.get('returnTo') ?? '')));
}

export async function logoutAction(): Promise<void> {
  const env = getEnv();
  const store = await createCookieSessionStore();
  const session = await store.get();
  if (session) await revokeRemoteSession(env.apiBaseUrl, session);
  (await cookies()).set(sessionCookieName(env.cookieSecure), '', expiredCookieAttributes(env));
  redirect('/login?reason=signed-out');
}
