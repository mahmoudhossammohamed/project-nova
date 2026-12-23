/** Enum values mirror services/api/prisma/schema.prisma. */
export const USER_STATUSES = [
  'ACTIVE',
  'PENDING_VERIFICATION',
  'RESTRICTED',
  'SUSPENDED',
  'BANNED',
  'PENDING_DELETION',
  'DELETED',
] as const;
export const ACCOUNT_TYPES = ['PERSONAL', 'CREATOR', 'BUSINESS'] as const;
export const VISIBILITIES = ['PUBLIC', 'FOLLOWERS', 'PRIVATE'] as const;
export const PROCESSING_STATUSES = [
  'PENDING_UPLOAD',
  'UPLOADED',
  'QUEUED',
  'PROCESSING',
  'READY',
  'FAILED',
  'REJECTED',
] as const;
export const MODERATION_STATUSES = ['ACTIVE', 'PENDING_REVIEW', 'REMOVED'] as const;
export const MEDIA_PURPOSES = [
  'VIDEO_SOURCE',
  'VIDEO_COVER',
  'AVATAR',
  'PROFILE_COVER',
  'PROJECT_IMAGE',
  'STORY_MEDIA',
  'CHAT_IMAGE',
  'CHAT_VIDEO',
  'VERIFICATION_DOCUMENT',
] as const;
export const REPORT_TARGET_TYPES = ['USER', 'VIDEO', 'COMMENT', 'PROJECT', 'STORY'] as const;
export const REPORT_REASONS = [
  'SPAM',
  'HARASSMENT',
  'HATE_SPEECH',
  'VIOLENCE',
  'NUDITY_OR_SEXUAL',
  'MISINFORMATION',
  'COPYRIGHT',
  'SELF_HARM',
  'IMPERSONATION',
  'OTHER',
] as const;
export const CASE_STATUSES = ['OPEN', 'IN_REVIEW', 'RESOLVED'] as const;
export const CASE_RESOLUTIONS = [
  'NO_ACTION',
  'CONTENT_REMOVED',
  'USER_WARNED',
  'USER_SUSPENDED',
  'USER_BANNED',
] as const;
export const MODERATION_ACTION_TYPES = [
  'REMOVE_CONTENT',
  'RESTORE_CONTENT',
  'WARN_USER',
  'SUSPEND_USER',
  'RESTRICT_USER',
  'BAN_USER',
  'RESTORE_USER',
  'DISMISS_CASE',
  'VERIFY_USER',
  'REVOKE_VERIFICATION',
  'CHANGE_ROLE',
  'APPEAL_DECISION',
] as const;
export const RULE_TYPES = ['KEYWORD', 'REGEX', 'LINK_DOMAIN'] as const;
export const RULE_ACTIONS = ['FLAG', 'HOLD_FOR_REVIEW', 'BLOCK'] as const;
export const RULE_APPLIES_TO = ['CAPTION', 'COMMENT', 'BIO', 'USERNAME', 'PROJECT'] as const;
export const FLAG_SOURCES = ['RULE', 'PROVIDER', 'USER_REPORT'] as const;
export const APPEAL_STATUSES = ['PENDING', 'UPHELD', 'OVERTURNED'] as const;
export const VERIFICATION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED'] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];
export type UserStatus = (typeof USER_STATUSES)[number];
export type Visibility = (typeof VISIBILITIES)[number];
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];
export type ModerationStatus = (typeof MODERATION_STATUSES)[number];
export type MediaPurpose = (typeof MEDIA_PURPOSES)[number];
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];
export type ReportReason = (typeof REPORT_REASONS)[number];
export type CaseStatus = (typeof CASE_STATUSES)[number];
export type CaseResolution = (typeof CASE_RESOLUTIONS)[number];
export type ModerationActionType = (typeof MODERATION_ACTION_TYPES)[number];
export type RuleType = (typeof RULE_TYPES)[number];
export type RuleAction = (typeof RULE_ACTIONS)[number];
export type RuleAppliesTo = (typeof RULE_APPLIES_TO)[number];
export type FlagSource = (typeof FLAG_SOURCES)[number];
export type AppealStatus = (typeof APPEAL_STATUSES)[number];
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
