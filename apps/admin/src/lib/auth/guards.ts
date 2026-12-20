import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasPermission, isStaffRole, type Permission } from '@nova/shared-contracts';
import { sanitizeReturnTo } from '../security/return-to';
import { readSessionFromCookies } from './cookie-store';
import type { SessionData } from './session';

export const REQUEST_PATH_HEADER = 'x-nova-path';

export const getSession = cache(async (): Promise<SessionData | null> => {
  const session = await readSessionFromCookies();
  return session && isStaffRole(session.user.role) ? session : null;
});

async function currentPath(): Promise<string> {
  return sanitizeReturnTo((await headers()).get(REQUEST_PATH_HEADER));
}

/** Server-component guard (defence in depth behind the proxy). */
export async function requireSession(): Promise<SessionData> {
  const session = await getSession();
  if (!session) redirect(`/login?returnTo=${encodeURIComponent(await currentPath())}`);
  return session;
}

/** Requires any of the permissions; otherwise renders the "no access" page. UI hint only: the API enforces too. */
export async function requirePermission(
  ...permissions: [Permission, ...Permission[]]
): Promise<SessionData> {
  const session = await requireSession();
  if (!permissions.some((p) => hasPermission(session.user.role, p))) redirect('/no-access');
  return session;
}
