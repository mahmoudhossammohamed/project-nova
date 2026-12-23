import { Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { createHash, randomBytes } from 'node:crypto';
import { AppConfigService } from '../../../config';
import { PrismaService } from '../../../database';
import type { RequestMetadata } from '../../../common/audit';
import { AccountStateService, type AuthUser } from '../../../common/auth';
import {
  FieldEncryptionService,
  base32Encode,
  generateTotpSecret,
  totpUri,
  verifyTotp,
} from '../../../common/crypto';
import { ApiException } from '../../../common/errors';
import { MailService } from '../../../common/mail';
import { RedisService, execAll, failClosed, readAttemptCounters } from '../../../common/redis';
import { SecurityEventsService } from '../../../common/security';
import { PasswordService } from '../password.service';
import { SessionService } from '../session.service';

const SECRET_PURPOSE = 'mfa-secret';
const RECOVERY_CODE_COUNT = 10;
const failKey = (userId: string) => `auth:mfa-fail:${userId}`;

export interface SecondFactorInput {
  mfaCode?: string;
  recoveryCode?: string;
}

/** `xxxx-xxxx-xxxx-xxxx` (80 bits) – shown once, stored only as a SHA-256 digest. */
export function generateRecoveryCode(): string {
  const raw = base32Encode(randomBytes(10)).toLowerCase();
  return raw.match(/.{4}/g)!.join('-');
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/g, '').toLowerCase();
}

export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
}

/**
 * TOTP second factor (RFC 6238) with single-use recovery codes.
 *
 *  - The shared secret is encrypted at rest (`FieldEncryptionService`) and shown once during enrolment.
 *  - A time step can be accepted only once (`lastUsedStep`), which defeats replay of a sniffed code.
 *  - Wrong codes feed the same failure budget as passwords (`LOGIN_MAX_FAILED_ATTEMPTS` per window and user).
 *  - Changing the factor (enable, disable, regenerate) revokes the user's other sessions and sends a notice.
 */
@Injectable()
export class MfaService {
  private readonly logger = new Logger(MfaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly encryption: FieldEncryptionService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly accountState: AccountStateService,
    private readonly redis: RedisService,
    private readonly security: SecurityEventsService,
    private readonly mail: MailService,
  ) {}

  async status(userId: string): Promise<{ enabled: boolean; recoveryCodesRemaining: number }> {
    const mfa = await this.prisma.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    if (!mfa?.enabledAt) return { enabled: false, recoveryCodesRemaining: 0 };
    const recoveryCodesRemaining = await this.prisma.mfaRecoveryCode.count({
      where: { userId, usedAt: null },
    });
    return { enabled: true, recoveryCodesRemaining };
  }

  /** Step 1 of enrolment: creates (or replaces) a pending secret. Nothing is enforced until it is confirmed. */
  async beginEnrollment(
    user: AuthUser,
  ): Promise<{ secret: string; otpauthUri: string; issuer: string; accountName: string }> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { email: true, mfa: { select: { enabledAt: true } } },
    });
    if (row.mfa?.enabledAt) {
      throw ApiException.conflict(
        'Two-factor authentication is already enabled',
        ErrorCode.MFA_ALREADY_ENABLED,
      );
    }
    const secret = generateTotpSecret();
    const secretEncrypted = this.encryption.encrypt(secret, SECRET_PURPOSE);
    await this.prisma.userMfa.upsert({
      where: { userId: user.id },
      create: { userId: user.id, secretEncrypted },
      update: { secretEncrypted, lastUsedStep: null, createdAt: new Date() },
    });
    const issuer = this.config.auth.mfaIssuer;
    return {
      secret,
      otpauthUri: totpUri(secret, row.email, issuer),
      issuer,
      accountName: row.email,
    };
  }

  /** Step 2: proves the authenticator works, switches MFA on and returns the one-time recovery codes. */
  async confirmEnrollment(
    user: AuthUser,
    code: string,
    meta: RequestMetadata,
  ): Promise<{ recoveryCodes: string[] }> {
    await this.assertNotLocked(user.id);
    const mfa = await this.prisma.userMfa.findUnique({ where: { userId: user.id } });
    if (!mfa) {
      throw ApiException.badRequest('Start the enrolment first', ErrorCode.MFA_NOT_ENABLED);
    }
    if (mfa.enabledAt) {
      throw ApiException.conflict(
        'Two-factor authentication is already enabled',
        ErrorCode.MFA_ALREADY_ENABLED,
      );
    }
    const step = verifyTotp(this.encryption.decrypt(mfa.secretEncrypted, SECRET_PURPOSE), code);
    if (step === null) {
      await this.recordFailure(user.id, meta);
      throw invalidFactor();
    }
    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    await this.prisma.$transaction(async (tx) => {
      await tx.userMfa.update({
        where: { userId: user.id },
        data: { enabledAt: new Date(), lastUsedStep: BigInt(step) },
      });
      await tx.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((value) => ({
          userId: user.id,
          codeHash: hashRecoveryCode(value),
        })),
      });
    });
    await this.clearFailures(user.id);
    await this.afterFactorChange(user, 'MFA_ENABLED', 'mfa-enabled', meta);
    return { recoveryCodes };
  }

  /**
   * Turns MFA off. Needs the account password (when it has one) AND a valid second factor, so a hijacked
   * access token alone cannot strip the protection.
   */
  async disable(
    user: AuthUser,
    input: SecondFactorInput & { password?: string },
    meta: RequestMetadata,
  ): Promise<void> {
    await this.assertEnabled(user.id);
    await this.assertPassword(user.id, input.password, meta);
    await this.assertSecondFactor(user.id, input, meta);
    await this.prisma.$transaction([
      this.prisma.userMfa.delete({ where: { userId: user.id } }),
      this.prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false } }),
      this.prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } }),
    ]);
    await this.afterFactorChange(user, 'MFA_DISABLED', 'mfa-disabled', meta);
  }

  async regenerateRecoveryCodes(
    user: AuthUser,
    input: SecondFactorInput & { password?: string },
    meta: RequestMetadata,
  ): Promise<{ recoveryCodes: string[] }> {
    await this.assertEnabled(user.id);
    await this.assertPassword(user.id, input.password, meta);
    await this.assertSecondFactor(user.id, input, meta);
    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    await this.prisma.$transaction([
      this.prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } }),
      this.prisma.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((value) => ({
          userId: user.id,
          codeHash: hashRecoveryCode(value),
        })),
      }),
    ]);
    return { recoveryCodes };
  }

  async isEnabled(userId: string): Promise<boolean> {
    const mfa = await this.prisma.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    return mfa?.enabledAt !== null && mfa?.enabledAt !== undefined;
  }

  /**
   * Second step of a sign-in (password or social login already proven).
   * `401 MFA_REQUIRED` when no code was sent, `401 MFA_INVALID` for a wrong/replayed/used code.
   */
  async assertSecondFactor(
    userId: string,
    input: SecondFactorInput,
    meta: RequestMetadata,
  ): Promise<void> {
    if (!input.mfaCode && !input.recoveryCode) {
      throw ApiException.unauthorized(
        'A two-factor authentication code is required',
        ErrorCode.MFA_REQUIRED,
      );
    }
    await this.assertNotLocked(userId);
    const ok = input.mfaCode
      ? await this.consumeTotp(userId, input.mfaCode)
      : await this.consumeRecoveryCode(userId, input.recoveryCode!, meta);
    if (!ok) {
      await this.recordFailure(userId, meta);
      throw invalidFactor();
    }
    await this.clearFailures(userId);
  }

  private async consumeTotp(userId: string, code: string): Promise<boolean> {
    const mfa = await this.prisma.userMfa.findUnique({ where: { userId } });
    if (!mfa?.enabledAt) return false;
    const step = verifyTotp(
      this.encryption.decrypt(mfa.secretEncrypted, SECRET_PURPOSE),
      code.trim(),
    );
    if (step === null) return false;
    // Conditional update: a step (and any older one) can be consumed only once.
    const claimed = await this.prisma.userMfa.updateMany({
      where: {
        userId,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: BigInt(step) } }],
      },
      data: { lastUsedStep: BigInt(step) },
    });
    return claimed.count === 1;
  }

  private async consumeRecoveryCode(
    userId: string,
    code: string,
    meta: RequestMetadata,
  ): Promise<boolean> {
    const claimed = await this.prisma.mfaRecoveryCode.updateMany({
      where: { userId, codeHash: hashRecoveryCode(code), usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) return false;
    await this.security.record('MFA_RECOVERY_USED', { actorId: userId, meta });
    return true;
  }

  private async assertEnabled(userId: string): Promise<void> {
    if (!(await this.isEnabled(userId))) {
      throw ApiException.badRequest(
        'Two-factor authentication is not enabled',
        ErrorCode.MFA_NOT_ENABLED,
      );
    }
  }

  private async assertPassword(
    userId: string,
    password: string | undefined,
    meta: RequestMetadata,
  ): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true },
    });
    // Accounts created through social login have no usable password: the second factor alone applies.
    if (!this.passwords.hasUsablePassword(row.passwordHash)) return;
    if (!password || !(await this.passwords.verify(row.passwordHash, password))) {
      await this.recordFailure(userId, meta);
      throw ApiException.forbidden('Current password is incorrect', ErrorCode.INVALID_CREDENTIALS);
    }
  }

  private async assertNotLocked(userId: string): Promise<void> {
    const [attempts] = await readAttemptCounters(this.redis, failKey(userId));
    if (attempts < this.config.auth.loginMaxFailedAttempts) return;
    const ttl = await failClosed(this.redis, () => this.redis.client.ttl(failKey(userId)));
    throw ApiException.tooManyRequests(
      ttl > 0 ? ttl : this.config.auth.loginFailureWindowSeconds,
      'Too many failed verification attempts, please try again later',
    );
  }

  private async recordFailure(userId: string, meta: RequestMetadata): Promise<void> {
    const key = failKey(userId);
    const [count] = await failClosed(this.redis, () =>
      execAll(
        this.redis.client
          .pipeline()
          .incr(key)
          .expire(key, this.config.auth.loginFailureWindowSeconds, 'NX'),
      ),
    );
    await this.security.record('MFA_FAILED', { actorId: userId, meta });
    if (Number(count) === this.config.auth.loginMaxFailedAttempts) {
      await this.security.record('MFA_LOCKED_OUT', { actorId: userId, meta });
    }
  }

  /** Best effort after a success: a counter left behind only makes the limit stricter. */
  private async clearFailures(userId: string): Promise<void> {
    try {
      await this.redis.client.del(failKey(userId));
    } catch (err) {
      this.logger.warn(`MFA failure counter not cleared: ${(err as Error).message}`);
    }
  }

  private async afterFactorChange(
    user: AuthUser,
    event: 'MFA_ENABLED' | 'MFA_DISABLED',
    variant: 'mfa-enabled' | 'mfa-disabled',
    meta: RequestMetadata,
  ): Promise<void> {
    await this.accountState.invalidate(user.id);
    const revoked = await this.sessions.revokeAllForUser(user.id, {
      exceptSessionId: user.sessionId,
    });
    await this.security.record(event, {
      actorId: user.id,
      actorRole: user.role,
      metadata: { sessionsRevoked: revoked.length },
      meta,
    });
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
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

function invalidFactor(): ApiException {
  return ApiException.unauthorized('The verification code is invalid', ErrorCode.MFA_INVALID);
}
