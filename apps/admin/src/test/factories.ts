import type { SessionData } from '@/lib/auth/session';

export const TEST_SECRET = 'unit-test-secret-that-is-definitely-long-enough-0123456789';
export const NOW = Date.UTC(2025, 0, 15, 12, 0, 0);

export function makeSession(overrides: Partial<SessionData> = {}): SessionData {
  return {
    v: 1,
    sid: 'sid-12345678',
    user: {
      id: 'u1',
      username: 'mod',
      displayName: 'Mod Erator',
      email: 'mod@example.com',
      role: 'MODERATOR',
    },
    accessToken: 'access-1',
    accessExpiresAt: NOW + 15 * 60_000,
    refreshToken: 'refresh-1',
    createdAt: NOW,
    lastActivityAt: NOW,
    ...overrides,
  };
}

export function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

export function authApiResponse(
  role: string,
  overrides: {
    status?: string;
    expiresIn?: number;
    accessToken?: string;
    refreshToken?: string;
  } = {},
) {
  return {
    user: {
      id: 'u1',
      email: 'staff@example.com',
      username: 'staff',
      role,
      status: overrides.status ?? 'ACTIVE',
      profile: { displayName: 'Staff Member' },
    },
    tokens: {
      accessToken: overrides.accessToken ?? 'new-access',
      refreshToken: overrides.refreshToken ?? 'new-refresh',
      expiresIn: overrides.expiresIn ?? 900,
      tokenType: 'Bearer',
    },
  };
}
