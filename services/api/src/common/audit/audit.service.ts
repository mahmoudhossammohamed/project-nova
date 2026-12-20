import { Injectable, Logger } from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaExecutor, PrismaService } from '../../database';
import { sanitizeAuditMetadata } from './sanitize';

export interface AuditEntry {
  actorId?: string | null;
  actorRole?: UserRole | null;
  /** Dot-separated, e.g. `auth.login`, `admin.user.suspend`. */
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  /** Never put secrets or message content here (secret-looking keys are redacted defensively). */
  metadata?: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Append-only audit trail (`audit_logs`).
 *
 *  - `log()` is best-effort: failures are logged and swallowed so auditing never breaks a request
 *    (use it for read-only or already-committed actions).
 *  - `logWithin(tx, …)` writes inside the caller's transaction and propagates errors (use it when the
 *    audit entry must commit atomically with the change, e.g. admin mutations).
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.logWithin(this.prisma, entry);
    } catch (err) {
      this.logger.error(`failed to write audit entry "${entry.action}": ${(err as Error).message}`);
    }
  }

  async logWithin(executor: PrismaExecutor, entry: AuditEntry): Promise<void> {
    await executor.auditLog.create({
      data: {
        actorId: entry.actorId ?? null,
        actorRole: entry.actorRole ?? null,
        action: entry.action,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
        metadata: sanitizeAuditMetadata(entry.metadata ?? {}) as Prisma.InputJsonValue,
        ipAddress: entry.ip ?? null,
        userAgent: entry.userAgent ?? null,
      },
    });
  }
}
