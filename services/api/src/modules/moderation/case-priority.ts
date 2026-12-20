import type { ReportReason } from '../../generated/prisma/client';
import { MAX_PRIORITY, REASON_WEIGHT } from './moderation.constants';

export interface PriorityInput {
  reportsCount: number;
  reasons: readonly ReportReason[];
  /** Highest severity (1..10) among rule flags attached to the case, 0 when none. */
  maxFlagSeverity: number;
}

/**
 * Queue priority (higher = review sooner), 0..100:
 * 5 per report (capped at 40) + 4 per rule severity point (max 40) + weight of the gravest reported reason.
 */
export function computeCasePriority(input: PriorityInput): number {
  const reports = Math.min(Math.max(input.reportsCount, 0), 8) * 5;
  const severity = Math.min(Math.max(input.maxFlagSeverity, 0), 10) * 4;
  const reason = input.reasons.reduce((max, r) => Math.max(max, REASON_WEIGHT[r] ?? 0), 0);
  return Math.min(reports + severity + reason, MAX_PRIORITY);
}
