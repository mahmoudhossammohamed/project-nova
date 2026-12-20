'use client';

import type { ReactNode } from 'react';
import { useT } from '@/i18n/client';
import { cn } from '@/lib/cn';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand';

const tones: Record<Tone, string> = {
  neutral: 'bg-subtle text-muted',
  success: 'bg-ok-soft text-ok',
  warning: 'bg-warn-soft text-warn',
  danger: 'bg-bad-soft text-bad',
  info: 'bg-info-soft text-info',
  brand: 'bg-brand-soft text-brand',
};

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Enum families rendered as pills: catalogue namespace (`enums.<kind>`) + tone per value. */
const STATUS_TONES = {
  userStatus: {
    ACTIVE: 'success',
    SUSPENDED: 'warning',
    BANNED: 'danger',
    PENDING_DELETION: 'neutral',
    DELETED: 'neutral',
  },
  role: { USER: 'neutral', MODERATOR: 'info', ADMIN: 'brand', SUPER_ADMIN: 'danger' },
  visibility: { PUBLIC: 'success', FOLLOWERS: 'info', PRIVATE: 'neutral' },
  processing: {
    PENDING_UPLOAD: 'neutral',
    UPLOADED: 'info',
    PROCESSING: 'info',
    READY: 'success',
    FAILED: 'danger',
  },
  moderationStatus: { ACTIVE: 'success', PENDING_REVIEW: 'warning', REMOVED: 'danger' },
  targetType: {
    USER: 'neutral',
    VIDEO: 'neutral',
    COMMENT: 'neutral',
    PROJECT: 'neutral',
    STORY: 'neutral',
  },
  caseStatus: { OPEN: 'warning', IN_REVIEW: 'info', RESOLVED: 'success' },
  resolution: {
    NO_ACTION: 'neutral',
    CONTENT_REMOVED: 'danger',
    USER_WARNED: 'warning',
    USER_SUSPENDED: 'warning',
    USER_BANNED: 'danger',
  },
  actionType: {
    REMOVE_CONTENT: 'danger',
    RESTORE_CONTENT: 'success',
    WARN_USER: 'warning',
    SUSPEND_USER: 'warning',
    BAN_USER: 'danger',
    RESTORE_USER: 'success',
    DISMISS_CASE: 'neutral',
    VERIFY_USER: 'success',
    REVOKE_VERIFICATION: 'warning',
    CHANGE_ROLE: 'info',
    APPEAL_DECISION: 'brand',
  },
  ruleType: { KEYWORD: 'neutral', REGEX: 'info', LINK_DOMAIN: 'neutral' },
  ruleAction: { FLAG: 'info', HOLD_FOR_REVIEW: 'warning', BLOCK: 'danger' },
  appealStatus: { PENDING: 'warning', UPHELD: 'neutral', OVERTURNED: 'success' },
  verificationStatus: {
    PENDING: 'warning',
    APPROVED: 'success',
    REJECTED: 'danger',
    REVOKED: 'neutral',
  },
  flagSource: { RULE: 'info', PROVIDER: 'brand', USER_REPORT: 'neutral' },
} as const satisfies Record<string, Record<string, Tone>>;

export type StatusKind = keyof typeof STATUS_TONES;

export function statusTone(kind: StatusKind, value: string): Tone {
  return (STATUS_TONES[kind] as Record<string, Tone>)[value] ?? 'neutral';
}

/** Localised label for an enum value (`enums.<kind>.<VALUE>`), falling back to the raw value. */
export function useEnumLabel() {
  const t = useT();
  return (kind: string, value: string | null | undefined) =>
    value ? t.dynamic(`enums.${kind}.${value}`, value) : '';
}

export function StatusPill({
  kind,
  value,
  className,
}: {
  kind: StatusKind;
  value: string;
  className?: string;
}) {
  const label = useEnumLabel();
  return (
    <Badge tone={statusTone(kind, value)} className={className}>
      {label(kind, value)}
    </Badge>
  );
}

/** Numeric case priority → tone (higher is more urgent). */
export function priorityTone(priority: number): Tone {
  if (priority >= 10) return 'danger';
  if (priority >= 5) return 'warning';
  if (priority >= 1) return 'info';
  return 'neutral';
}
