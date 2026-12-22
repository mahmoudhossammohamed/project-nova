import { ReportReason, UserRole } from '../../generated/prisma/client';

/** Roles from least to most privileged; used for “cannot act on equal or higher roles”. */
export const ROLE_RANK: Record<UserRole, number> = {
  USER: 0,
  SUPPORT: 1,
  MODERATOR: 2,
  ADMIN: 3,
  SUPER_ADMIN: 4,
};

/** Reasons that move a case up the queue (self-harm and violence first). */
export const REASON_WEIGHT: Record<ReportReason, number> = {
  SELF_HARM: 30,
  VIOLENCE: 25,
  NUDITY_OR_SEXUAL: 20,
  HATE_SPEECH: 20,
  HARASSMENT: 15,
  IMPERSONATION: 10,
  COPYRIGHT: 10,
  MISINFORMATION: 5,
  SPAM: 5,
  OTHER: 0,
};

export const MAX_PRIORITY = 100;
export const APPEAL_WINDOW_DAYS = 30;
export const SCREENING_CONTEXTS = ['CAPTION', 'COMMENT', 'BIO', 'USERNAME', 'PROJECT'] as const;
export type ScreeningContext = (typeof SCREENING_CONTEXTS)[number];

/** Actions a user may appeal (restorations and bookkeeping entries are not appealable). */
export const APPEALABLE_ACTIONS = [
  'REMOVE_CONTENT',
  'WARN_USER',
  'SUSPEND_USER',
  'RESTRICT_USER',
  'BAN_USER',
] as const;
/** Actions shown to the affected user in `GET /me/moderation`. */
export const USER_VISIBLE_ACTIONS = [
  'REMOVE_CONTENT',
  'RESTORE_CONTENT',
  'WARN_USER',
  'SUSPEND_USER',
  'RESTRICT_USER',
  'BAN_USER',
  'RESTORE_USER',
  'REVOKE_VERIFICATION',
] as const;
