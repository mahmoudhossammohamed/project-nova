import { isStaffRole } from '@nova/shared-contracts';
import { authResponseSchema } from '../api/schemas';
import type { SessionData } from './session';

export type LoginFailure =
  'invalid' | 'rate_limited' | 'unavailable' | 'mfa_required' | 'mfa_invalid';
export type LoginResult =
  | { ok: true; session: SessionData }
  | { ok: false; reason: LoginFailure; retryAfterSeconds?: number };

export interface LoginOptions {
  baseUrl: string;
  identifier: string;
  password: string;
  /** Six-digit authenticator code (second step of an MFA sign-in). */
  mfaCode?: string;
  /** Single-use recovery code, instead of `mfaCode`. */
  recoveryCode?: string;
  fetchImpl?: typeof fetch;
  now?: number;
  requestId?: string;
  deviceName?: string;
}

/**
 * Authenticates against `POST /auth/login` and only yields a session for active staff accounts.
 * Non-staff, restricted and wrong-password outcomes are indistinguishable to the caller (`invalid`)
 * so the form cannot be used to probe roles or account state. `mfa_required` is only answered by the
 * API after a correct password, so it reveals nothing the password did not already prove.
 */
export async function authenticateStaff(opts: LoginOptions): Promise<LoginResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now();
  let res: Response;
  try {
    res = await doFetch(`${opts.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(opts.requestId ? { 'x-request-id': opts.requestId } : {}),
      },
      body: JSON.stringify({
        identifier: opts.identifier,
        password: opts.password,
        ...(opts.mfaCode ? { mfaCode: opts.mfaCode } : {}),
        ...(opts.recoveryCode && !opts.mfaCode ? { recoveryCode: opts.recoveryCode } : {}),
        deviceName: opts.deviceName ?? 'Admin dashboard',
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, reason: 'unavailable' };
  }

  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after'));
    return {
      ok: false,
      reason: 'rate_limited',
      ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}),
    };
  }
  if (res.status >= 500) return { ok: false, reason: 'unavailable' };
  if (res.status === 401) {
    const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
    if (body?.code === 'MFA_REQUIRED') return { ok: false, reason: 'mfa_required' };
    if (body?.code === 'MFA_INVALID') return { ok: false, reason: 'mfa_invalid' };
    return { ok: false, reason: 'invalid' };
  }
  if (!res.ok) return { ok: false, reason: 'invalid' };

  const parsed = authResponseSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return { ok: false, reason: 'unavailable' };
  const { user, tokens } = parsed.data;

  if (!isStaffRole(user.role) || user.status !== 'ACTIVE') {
    // Do not leave a usable session behind for an account that may not use the dashboard.
    await revokeRemoteSession(opts.baseUrl, tokens, doFetch);
    return { ok: false, reason: 'invalid' };
  }

  return {
    ok: true,
    session: {
      v: 1,
      sid: crypto.randomUUID(),
      user: {
        id: user.id,
        username: user.username,
        displayName: user.profile.displayName,
        email: user.email,
        role: user.role,
      },
      accessToken: tokens.accessToken,
      accessExpiresAt: now + tokens.expiresIn * 1000,
      refreshToken: tokens.refreshToken,
      createdAt: now,
      lastActivityAt: now,
    },
  };
}

/** Best-effort `POST /auth/logout`; failures are ignored because the local session is dropped regardless. */
export async function revokeRemoteSession(
  baseUrl: string,
  tokens: { accessToken: string; refreshToken: string },
  doFetch: typeof fetch = fetch,
): Promise<void> {
  await doFetch(`${baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${tokens.accessToken}`,
    },
    body: JSON.stringify({ refreshToken: tokens.refreshToken }),
    cache: 'no-store',
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);
}
