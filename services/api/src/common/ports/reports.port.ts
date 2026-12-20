import type { ReportReason, ReportTargetType } from '../../generated/prisma/client';

/** Injection token of the reports implementation (bound by the `moderation` module). */
export const REPORTS_PORT = Symbol('REPORTS_PORT');

export interface ReportSubmission {
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  /** Owner of the reported content (the user themself for `USER` reports). */
  targetUserId: string | null;
  reason: ReportReason;
  details?: string | null;
}

/**
 * The feature modules (social, comments, projects) validate that the reporter may see the target and is
 * not reporting themself, then hand the report to the moderation module.
 *
 * The implementation creates/updates the `ModerationCase`, stores the `Report` row and answers
 * `409 ALREADY_REPORTED` (`ErrorCode.ALREADY_REPORTED`) for a repeated report of the same target.
 */
export interface ReportsPort {
  submit(report: ReportSubmission): Promise<{ id: string }>;
}
