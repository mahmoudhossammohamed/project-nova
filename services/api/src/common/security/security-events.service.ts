import { Injectable, Logger } from '@nestjs/common';
import type { UserRole } from '../../generated/prisma/client';
import { AuditService, type RequestMetadata } from '../audit';
import { MetricsService } from '../metrics/metrics.service';

/**
 * Security-relevant events. Every event is written to the audit trail, counted in Prometheus
 * (`nova_security_events_total{event}`) and – for the high-severity ones – logged at `warn` so log-based alerts fire.
 */
export const SECURITY_EVENTS = {
  LOGIN_FAILED: { action: 'auth.login_failed', severity: 'info' },
  LOGIN_LOCKED_OUT: { action: 'auth.login_locked_out', severity: 'warn' },
  LOGIN_SUSPICIOUS: { action: 'auth.suspicious_login', severity: 'warn' },
  REFRESH_REUSE: { action: 'auth.refresh_token_reuse', severity: 'warn' },
  MFA_FAILED: { action: 'auth.mfa_failed', severity: 'info' },
  MFA_LOCKED_OUT: { action: 'auth.mfa_locked_out', severity: 'warn' },
  MFA_ENABLED: { action: 'auth.mfa_enabled', severity: 'info' },
  MFA_DISABLED: { action: 'auth.mfa_disabled', severity: 'warn' },
  MFA_RECOVERY_USED: { action: 'auth.mfa_recovery_code_used', severity: 'warn' },
  OTP_FAILED: { action: 'auth.phone_otp_failed', severity: 'info' },
  OAUTH_FAILED: { action: 'auth.oauth_failed', severity: 'warn' },
  OAUTH_LINKED: { action: 'auth.oauth_linked', severity: 'info' },
  ACCESS_DENIED: { action: 'security.access_denied', severity: 'info' },
  UPLOAD_REJECTED: { action: 'security.upload_rejected', severity: 'warn' },
  MALWARE_DETECTED: { action: 'security.malware_detected', severity: 'warn' },
} as const;

export type SecurityEventName = keyof typeof SECURITY_EVENTS;

export interface SecurityEventInput {
  actorId?: string | null;
  actorRole?: UserRole | null;
  entityType?: string | null;
  entityId?: string | null;
  /** Never put secrets, codes, tokens or personal data in here. */
  metadata?: Record<string, unknown>;
  meta?: Pick<RequestMetadata, 'ip' | 'userAgent'> & { requestId?: string };
}

@Injectable()
export class SecurityEventsService {
  private readonly logger = new Logger('Security');

  constructor(
    private readonly audit: AuditService,
    private readonly metrics: MetricsService,
  ) {}

  async record(event: SecurityEventName, input: SecurityEventInput = {}): Promise<void> {
    const { action, severity } = SECURITY_EVENTS[event];
    this.metrics.observeSecurityEvent(event);
    if (severity === 'warn') {
      this.logger.warn(
        `${action} actor=${input.actorId ?? '-'} ip=${input.meta?.ip ?? '-'} request=${input.meta?.requestId ?? '-'}`,
      );
    }
    await this.audit.log({
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? null,
      action,
      entityType: input.entityType ?? 'user',
      entityId: input.entityId ?? input.actorId ?? null,
      metadata: { ...(input.metadata ?? {}), requestId: input.meta?.requestId },
      ip: input.meta?.ip,
      userAgent: input.meta?.userAgent,
    });
  }
}
