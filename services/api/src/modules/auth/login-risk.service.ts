import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config';
import { PrismaService } from '../../database';
import type { RequestMetadata } from '../../common/audit';
import { MailService } from '../../common/mail';
import { SecurityEventsService } from '../../common/security';
import type { UserRole } from '../../generated/prisma/client';

interface SignedInUser {
  id: string;
  email: string;
  role: UserRole;
  displayName: string;
  language?: string | null;
}

/**
 * Flags sign-ins from a device the account has never used. A sign-in is "new" when neither its IP address
 * nor its user agent matches any session the account ever had (so ordinary IP changes on a known phone stay
 * quiet). A new device raises a `suspicious_login` security event and e-mails the owner (`SECURITY_NEW_DEVICE_ALERTS`).
 * The very first sign-in of an account is never flagged.
 */
@Injectable()
export class LoginRiskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly security: SecurityEventsService,
    private readonly mail: MailService,
  ) {}

  /** Call BEFORE the new session is created, so it does not match itself. */
  async isNewDevice(userId: string, meta: RequestMetadata): Promise<boolean> {
    if (!meta.ip && !meta.userAgent) return false;
    const history = await this.prisma.refreshToken.findFirst({
      where: { userId },
      select: { id: true },
    });
    if (!history) return false;
    const known = await this.prisma.refreshToken.findFirst({
      where: {
        userId,
        OR: [
          ...(meta.ip ? [{ ipAddress: meta.ip }] : []),
          ...(meta.userAgent ? [{ userAgent: meta.userAgent }] : []),
        ],
      },
      select: { id: true },
    });
    return !known;
  }

  async reportNewDevice(
    user: SignedInUser,
    meta: RequestMetadata,
    deviceName: string | null | undefined,
  ): Promise<void> {
    await this.security.record('LOGIN_SUSPICIOUS', {
      actorId: user.id,
      actorRole: user.role,
      metadata: { reason: 'new_device' },
      meta,
    });
    if (!this.config.auth.newDeviceAlerts) return;
    await this.mail.send('security-alert', user.email, user.language, {
      variant: 'new-login',
      displayName: user.displayName,
      device: deviceName ?? meta.userAgent ?? '',
      ip: meta.ip ?? '',
      when: new Date().toISOString(),
    });
  }
}
