import { UserStatus } from '../../generated/prisma/client';

/**
 * Accounts that other users may see and interact with. PENDING_VERIFICATION and RESTRICTED accounts are
 * limited in what *they* may do (read-only, see `JwtAuthGuard`) but they are not hidden from others;
 * SUSPENDED, BANNED, PENDING_DELETION and DELETED accounts are.
 */
export const PUBLIC_USER_STATUSES: UserStatus[] = [
  UserStatus.ACTIVE,
  UserStatus.PENDING_VERIFICATION,
  UserStatus.RESTRICTED,
];

/** Signed-in accounts that may only read (and reach `@AllowRestricted()` routes). */
export const READ_ONLY_USER_STATUSES: UserStatus[] = [
  UserStatus.PENDING_VERIFICATION,
  UserStatus.RESTRICTED,
];

export function isPublicStatus(status: UserStatus): boolean {
  return PUBLIC_USER_STATUSES.includes(status);
}

export function isReadOnlyStatus(status: UserStatus): boolean {
  return READ_ONLY_USER_STATUSES.includes(status);
}
