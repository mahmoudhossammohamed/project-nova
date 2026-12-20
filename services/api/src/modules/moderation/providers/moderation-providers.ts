import type { ReportTargetType } from '../../../generated/prisma/client';

/**
 * Pluggable moderation signals. **Everything a provider returns is advisory**: it can only add an
 * `AutoFlag` (and move the content to `PENDING_REVIEW` for a human), it can never remove content or
 * punish a user on its own (ADR 0006). Only the DB-configured rules engine may `BLOCK` a write, and
 * that is an explicit, admin-authored policy. The shipped implementations are `Noop*` – wiring a real
 * vendor means providing another implementation of the token; nothing else changes.
 */
export interface ProviderLabel {
  label: string;
  /** 0..1 confidence, when the vendor reports one. */
  score?: number | null;
}

export interface ProviderVerdict {
  /** Provider id, stored on the `AutoFlag` (`provider` column). */
  provider: string;
  labels: ProviderLabel[];
  /** `HOLD` asks for human review before the content stays visible; `FLAG` only informs moderators. */
  suggestion: 'FLAG' | 'HOLD';
  excerpt?: string;
}

export interface TextModerationProvider {
  analyze(input: { context: string; text: string }): Promise<ProviderVerdict | null>;
}

export interface MediaModerationProvider {
  analyze(input: {
    targetType: ReportTargetType;
    targetId: string;
    storageKey: string;
  }): Promise<ProviderVerdict | null>;
}

export interface SpamDetectionProvider {
  analyze(input: {
    userId: string;
    context: string;
    text: string;
  }): Promise<ProviderVerdict | null>;
}

/** Intake for copyright complaints (DMCA-style): forwarding only, no automatic takedown. */
export interface CopyrightIntakeProvider {
  submit(input: {
    reportId: string;
    caseId: string;
    targetType: ReportTargetType;
    targetId: string;
    reporterId: string;
    details: string | null;
  }): Promise<void>;
}

export const TEXT_MODERATION_PROVIDER = Symbol('TEXT_MODERATION_PROVIDER');
export const MEDIA_MODERATION_PROVIDER = Symbol('MEDIA_MODERATION_PROVIDER');
export const SPAM_DETECTION_PROVIDER = Symbol('SPAM_DETECTION_PROVIDER');
export const COPYRIGHT_INTAKE_PROVIDER = Symbol('COPYRIGHT_INTAKE_PROVIDER');

export class NoopTextModerationProvider implements TextModerationProvider {
  analyze(): Promise<ProviderVerdict | null> {
    return Promise.resolve(null);
  }
}
export class NoopMediaModerationProvider implements MediaModerationProvider {
  analyze(): Promise<ProviderVerdict | null> {
    return Promise.resolve(null);
  }
}
export class NoopSpamDetectionProvider implements SpamDetectionProvider {
  analyze(): Promise<ProviderVerdict | null> {
    return Promise.resolve(null);
  }
}
export class NoopCopyrightIntakeProvider implements CopyrightIntakeProvider {
  submit(): Promise<void> {
    return Promise.resolve();
  }
}
