import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { AppConfigService } from '../../../config';
import { isPrismaError, PrismaService } from '../../../database';
import type { RequestMetadata } from '../../../common/audit';
import { AccountStateService, type AuthUser } from '../../../common/auth';
import {
  FieldEncryptionService,
  maskPhone,
  normalizePhone,
  PHONE_PURPOSE,
} from '../../../common/crypto';
import { ApiException } from '../../../common/errors';
import { MailService } from '../../../common/mail';
import { SecurityEventsService } from '../../../common/security';
import { SmsService } from '../../../common/sms';
import { AuditService } from '../../../common/audit';
import { PasswordService } from '../password.service';

const OTP_PURPOSE = 'phone-otp';

export interface PhoneCodeRequested {
  /** The code is valid this long. */
  expiresInSeconds: number;
  /** Earliest moment a new code may be requested. */
  resendAfterSeconds: number;
}

/**
 * Phone verification with a six-digit one-time code sent by SMS.
 *
 *  - The number is stored encrypted + as an HMAC blind index (unique among verified numbers); the code only as a keyed hash.
 *  - Requests are throttled (resend cooldown + hourly cap per user) and codes allow a limited number of attempts.
 *  - The response never reveals whether another account already uses the number: the request is accepted
 *    either way and the code simply cannot be redeemed (no SMS is sent for a number that belongs to someone else).
 *  - A verified phone adds a verification level; it never grants permissions.
 */
@Injectable()
export class PhoneService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly encryption: FieldEncryptionService,
    private readonly sms: SmsService,
    private readonly accountState: AccountStateService,
    private readonly passwords: PasswordService,
    private readonly security: SecurityEventsService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  private assertEnabled(): void {
    if (!this.sms.enabled) throw ApiException.featureDisabled('phone-verification');
  }

  private codeHash(code: string, requestId: string): string {
    return this.encryption.blindIndex(`${requestId}:${code}`, OTP_PURPOSE);
  }

  async requestCode(
    user: AuthUser,
    rawPhone: string,
    meta: RequestMetadata,
  ): Promise<PhoneCodeRequested> {
    this.assertEnabled();
    const phone = normalizePhone(rawPhone);
    if (!phone) {
      throw ApiException.validation([
        { field: 'phone', message: 'must be an international number such as +201001234567' },
      ]);
    }
    const phoneHash = this.encryption.blindIndex(phone, PHONE_PURPOSE);
    const { phone: phoneConfig } = this.config.auth;

    const own = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { phoneHash: true, phoneVerifiedAt: true },
    });
    if (own.phoneVerifiedAt && own.phoneHash === phoneHash) {
      throw ApiException.conflict(
        'This phone number is already verified on your account',
        ErrorCode.PHONE_ALREADY_VERIFIED,
      );
    }

    const now = new Date();
    const hourAgo = new Date(now.getTime() - 3_600_000);
    const [latest, sentLastHour] = await Promise.all([
      this.prisma.phoneVerification.findFirst({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        select: { lastSentAt: true },
      }),
      this.prisma.phoneVerification.count({
        where: { userId: user.id, createdAt: { gt: hourAgo } },
      }),
    ]);
    if (latest) {
      const waitMs = latest.lastSentAt.getTime() + phoneConfig.resendSeconds * 1000 - now.getTime();
      if (waitMs > 0)
        throw ApiException.tooManyRequests(
          waitMs / 1000,
          'Please wait before requesting another code',
        );
    }
    if (sentLastHour >= phoneConfig.maxSendsPerHour) {
      throw ApiException.tooManyRequests(
        3600,
        'Too many verification codes requested, try again later',
      );
    }

    const takenByOther = await this.prisma.user.findFirst({
      where: { phoneHash, phoneVerifiedAt: { not: null }, id: { not: user.id } },
      select: { id: true },
    });
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const requestId = randomUUID();
    const row = await this.prisma.$transaction(async (tx) => {
      // only the newest code is redeemable
      await tx.phoneVerification.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: now },
      });
      return tx.phoneVerification.create({
        data: {
          id: requestId,
          userId: user.id,
          phoneEncrypted: this.encryption.encrypt(phone, PHONE_PURPOSE),
          phoneHash,
          // A number that belongs to someone else gets a code nobody knows (indistinguishable response).
          codeHash: this.codeHash(takenByOther ? `x${randomInt(1e9)}` : code, requestId),
          expiresAt: new Date(now.getTime() + phoneConfig.otpTtlMinutes * 60_000),
        },
      });
    });
    if (!takenByOther) {
      const delivered = await this.sms.send(
        phone,
        `${this.config.appName}: your verification code is ${code}. It expires in ${phoneConfig.otpTtlMinutes} minutes. Never share it.`,
      );
      if (!delivered) {
        await this.prisma.phoneVerification.update({
          where: { id: row.id },
          data: { consumedAt: new Date() },
        });
        throw new ApiException(
          503,
          ErrorCode.INTERNAL_ERROR,
          'The verification code could not be sent, please try again later',
        );
      }
    }
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.phone_code_requested',
      entityType: 'user',
      entityId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return {
      expiresInSeconds: phoneConfig.otpTtlMinutes * 60,
      resendAfterSeconds: phoneConfig.resendSeconds,
    };
  }

  async verifyCode(user: AuthUser, code: string, meta: RequestMetadata): Promise<void> {
    this.assertEnabled();
    const now = new Date();
    const row = await this.prisma.phoneVerification.findFirst({
      where: { userId: user.id, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) throw otpInvalid();
    if (row.expiresAt <= now) {
      throw ApiException.badRequest('The code has expired', ErrorCode.OTP_EXPIRED);
    }
    // Spend an attempt first (atomically) so parallel guesses cannot exceed the budget.
    const attempt = await this.prisma.phoneVerification.updateMany({
      where: {
        id: row.id,
        consumedAt: null,
        attempts: { lt: this.config.auth.phone.otpMaxAttempts },
      },
      data: { attempts: { increment: 1 } },
    });
    if (attempt.count !== 1) throw otpInvalid();

    const expected = Buffer.from(row.codeHash);
    const supplied = Buffer.from(this.codeHash(code.trim(), row.id));
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
      await this.security.record('OTP_FAILED', { actorId: user.id, actorRole: user.role, meta });
      throw otpInvalid();
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.phoneVerification.updateMany({
          where: { id: row.id, consumedAt: null },
          data: { consumedAt: now },
        });
        if (claimed.count !== 1) throw otpInvalid();
        await tx.user.update({
          where: { id: user.id },
          data: {
            phoneEncrypted: row.phoneEncrypted,
            phoneHash: row.phoneHash,
            phoneVerifiedAt: now,
          },
        });
      });
    } catch (error) {
      // Somebody else verified this number in the meantime.
      if (isPrismaError(error, 'P2002')) throw otpInvalid();
      throw error;
    }
    await this.accountState.invalidate(user.id);
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.phone_verified',
      entityType: 'user',
      entityId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    await this.notify(user.id, 'phone-verified');
  }

  /** Unlinks the verified number (password required when the account has one). */
  async remove(user: AuthUser, password: string | undefined, meta: RequestMetadata): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { passwordHash: true, phoneVerifiedAt: true },
    });
    if (this.passwords.hasUsablePassword(row.passwordHash)) {
      if (!password || !(await this.passwords.verify(row.passwordHash, password))) {
        throw ApiException.forbidden(
          'Current password is incorrect',
          ErrorCode.INVALID_CREDENTIALS,
        );
      }
    }
    if (!row.phoneVerifiedAt) throw ApiException.notFound('No phone number is linked');
    await this.prisma.user.update({
      where: { id: user.id },
      data: { phoneEncrypted: null, phoneHash: null, phoneVerifiedAt: null },
    });
    await this.accountState.invalidate(user.id);
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.phone_removed',
      entityType: 'user',
      entityId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  /** Masked number of the user (`null` when none is verified). */
  async maskedPhone(userId: string): Promise<string | null> {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phoneEncrypted: true, phoneVerifiedAt: true },
    });
    if (!row?.phoneEncrypted || !row.phoneVerifiedAt) return null;
    return maskPhone(this.encryption.decrypt(row.phoneEncrypted, PHONE_PURPOSE));
  }

  private async notify(userId: string, variant: 'phone-verified'): Promise<void> {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        profile: { select: { displayName: true } },
        settings: { select: { language: true } },
      },
    });
    if (row) {
      await this.mail.send('security-alert', row.email, row.settings?.language, {
        variant,
        displayName: row.profile?.displayName ?? '',
      });
    }
  }
}

function otpInvalid(): ApiException {
  return ApiException.badRequest('The code is invalid', ErrorCode.OTP_INVALID);
}
