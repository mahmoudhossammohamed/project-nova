import { Injectable, Logger } from '@nestjs/common';
import { APP_SETTING_KEYS, ErrorCode } from '@nova/shared-contracts';
import { AppConfigService } from '../../config';
import { isPrismaError, PrismaService } from '../../database';
import { AuthTokenType, Prisma, UserStatus } from '../../generated/prisma/client';
import { AuditService, type RequestMetadata } from '../../common/audit';
import { AccountStateService, type AuthUser } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { normalizeLocale, type Locale } from '../../common/http/locale';
import { MailService } from '../../common/mail';
import { userMeInclude, UserPresenter, type UserMeSource } from '../../common/presenters';
import { SecurityEventsService } from '../../common/security';
import { AppSettingsService } from '../../common/settings';
import {
  assertPasswordPolicy,
  checkUsername,
  normalizeEmail,
  normalizeUsername,
} from '../../common/validation';
import type {
  AuthResponseDto,
  AuthTokensDto,
  ChangePasswordDto,
  LoginDto,
  RegisterDto,
  SessionDto,
  UsernameAvailabilityDto,
} from './dto/auth.dto';
import { LoginRiskService } from './login-risk.service';
import { LoginThrottleService } from './login-throttle.service';
import { MfaService } from './mfa/mfa.service';
import { OneTimeTokenService } from './one-time-token.service';
import { PasswordService } from './password.service';
import { SessionService } from './session.service';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** A second reset mail for the same account is not sent within this window. */
const RESET_MAIL_COOLDOWN_MS = 60_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: OneTimeTokenService,
    private readonly loginThrottle: LoginThrottleService,
    private readonly accountState: AccountStateService,
    private readonly presenter: UserPresenter,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly settings: AppSettingsService,
    private readonly mfa: MfaService,
    private readonly risk: LoginRiskService,
    private readonly security: SecurityEventsService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Registration & login
  // ---------------------------------------------------------------------------------------------

  async register(
    dto: RegisterDto,
    meta: RequestMetadata,
    locale: Locale,
  ): Promise<AuthResponseDto> {
    if (!(await this.settings.getBoolean(APP_SETTING_KEYS.REGISTRATION_OPEN))) {
      throw ApiException.forbidden('Registration is currently closed', ErrorCode.FORBIDDEN);
    }
    const email = normalizeEmail(dto.email);
    const username = normalizeUsername(dto.username);
    assertPasswordPolicy(dto.password, { email, username });

    const [emailTaken, usernameTaken] = await Promise.all([
      this.prisma.user.findUnique({ where: { email }, select: { id: true } }),
      this.prisma.user.findUnique({ where: { username }, select: { id: true } }),
    ]);
    if (emailTaken) throw emailTakenError();
    if (usernameTaken) throw usernameTakenError();

    const passwordHash = await this.passwords.hash(dto.password);
    try {
      const { user, tokens, verificationToken } = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email,
            username,
            passwordHash,
            status: this.config.auth.requireVerifiedEmail
              ? UserStatus.PENDING_VERIFICATION
              : UserStatus.ACTIVE,
            profile: { create: { displayName: dto.displayName?.trim() || username } },
            settings: { create: { language: locale } },
          },
          include: userMeInclude,
        });
        const verificationToken = await this.tokens.issue(
          created.id,
          AuthTokenType.EMAIL_VERIFICATION,
          this.config.auth.emailVerificationTtlHours * HOUR_MS,
          { executor: tx },
        );
        const issued = await this.sessions.createSession(created, meta, null, tx);
        return { user: created, tokens: issued, verificationToken };
      });

      await this.mail.send('verify-email', email, locale, {
        token: verificationToken,
        displayName: user.profile?.displayName ?? username,
        expiresInHours: String(this.config.auth.emailVerificationTtlHours),
      });
      await this.audit.log({
        actorId: user.id,
        actorRole: user.role,
        action: 'auth.register',
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return { user: await this.presenter.toMeView(user), tokens: toTokensDto(tokens) };
    } catch (error) {
      if (isPrismaError(error, 'P2002')) {
        // Lost a race against a concurrent registration with the same email/username.
        const stillFree = await this.prisma.user.findUnique({
          where: { email },
          select: { id: true },
        });
        throw stillFree ? emailTakenError() : usernameTakenError();
      }
      throw error;
    }
  }

  async login(dto: LoginDto, meta: RequestMetadata): Promise<AuthResponseDto> {
    const identifier = (dto.identifier ?? dto.email ?? dto.username ?? '').trim().toLowerCase();
    if (!identifier) {
      throw ApiException.validation([{ field: 'identifier', message: 'identifier is required' }]);
    }
    await this.loginThrottle.assertAllowed(identifier, meta.ip);

    const user = await this.prisma.user.findUnique({
      where: identifier.includes('@') ? { email: identifier } : { username: identifier },
      include: userMeInclude,
    });
    // Always burn one hash verification so the response time does not reveal whether the account exists.
    const candidate = user && user.status !== UserStatus.DELETED ? user : null;
    const passwordOk = candidate
      ? await this.passwords.verify(candidate.passwordHash, dto.password)
      : await this.passwords.verifyDummy(dto.password);
    if (!candidate || !passwordOk) {
      await this.loginThrottle.recordFailure(identifier, meta.ip);
      await this.security.record('LOGIN_FAILED', {
        actorId: candidate?.id ?? null,
        entityId: candidate?.id ?? null,
        metadata: { identifierHash: LoginThrottleService.identifierKey(identifier) },
        meta,
      });
      throw ApiException.unauthorized(
        'Invalid email/username or password',
        ErrorCode.INVALID_CREDENTIALS,
      );
    }
    // The password is correct; a second factor (when enrolled) is still required before any session exists.
    if (candidate.mfaEnabled) {
      await this.mfa.assertSecondFactor(
        candidate.id,
        { mfaCode: dto.mfaCode, recoveryCode: dto.recoveryCode },
        meta,
      );
    }
    await this.loginThrottle.reset(identifier, meta.ip);

    const rehash = this.passwords.needsRehash(candidate.passwordHash)
      ? await this.passwords.hash(dto.password)
      : undefined;
    return this.completeSignIn(candidate, meta, {
      deviceName: dto.deviceName,
      method: 'password',
      newPasswordHash: rehash,
    });
  }

  /**
   * Shared tail of every successful primary authentication (password or social login): restores accounts
   * pending deletion, flags new devices, opens the session and audits the sign-in. The caller has already
   * proven the credential AND, where enrolled, the second factor.
   */
  async completeSignIn(
    candidate: UserMeSource,
    meta: RequestMetadata,
    options: { deviceName?: string | null; method: string; newPasswordHash?: string },
  ): Promise<AuthResponseDto> {
    const locale = normalizeLocale(candidate.settings?.language);
    let cancelledDeletion = false;
    const updates: Prisma.UserUpdateInput = { lastActiveAt: new Date() };
    if (options.newPasswordHash) updates.passwordHash = options.newPasswordHash;
    if (candidate.status === UserStatus.PENDING_DELETION) {
      updates.status = UserStatus.ACTIVE;
      updates.deletionRequestedAt = null;
      updates.deletionScheduledAt = null;
      cancelledDeletion = true;
    }
    await this.prisma.user.update({ where: { id: candidate.id }, data: updates });
    if (cancelledDeletion) {
      await this.accountState.invalidate(candidate.id);
      await this.mail.send('account-deletion-cancelled', candidate.email, locale, {
        displayName: candidate.profile?.displayName ?? candidate.username,
      });
      await this.audit.log({
        actorId: candidate.id,
        actorRole: candidate.role,
        action: 'account.deletion_cancelled',
        entityType: 'user',
        entityId: candidate.id,
        metadata: { via: 'login' },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    }

    const newDevice = await this.risk.isNewDevice(candidate.id, meta);
    const issued = await this.sessions.createSession(candidate, meta, options.deviceName);
    if (newDevice) {
      await this.risk.reportNewDevice(
        {
          id: candidate.id,
          email: candidate.email,
          role: candidate.role,
          displayName: candidate.profile?.displayName ?? candidate.username,
          language: candidate.settings?.language,
        },
        meta,
        options.deviceName,
      );
    }
    await this.audit.log({
      actorId: candidate.id,
      actorRole: candidate.role,
      action: 'auth.login',
      entityType: 'user',
      entityId: candidate.id,
      metadata: { cancelledDeletion, method: options.method, newDevice },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    const fresh = await this.prisma.user.findUniqueOrThrow({
      where: { id: candidate.id },
      include: userMeInclude,
    });
    return { user: await this.presenter.toMeView(fresh), tokens: toTokensDto(issued) };
  }

  async refresh(refreshToken: string, meta: RequestMetadata): Promise<AuthTokensDto> {
    return toTokensDto(await this.sessions.rotate(refreshToken, meta));
  }

  // ---------------------------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------------------------

  async logout(
    user: AuthUser,
    refreshToken: string | undefined,
    meta: RequestMetadata,
  ): Promise<void> {
    const revokedOwnToken = refreshToken
      ? await this.sessions.revokeByRefreshToken(user.id, refreshToken)
      : false;
    if (!revokedOwnToken) await this.sessions.revokeFamily(user.sessionId);
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.logout',
      entityType: 'user',
      entityId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  async logoutAll(user: AuthUser, meta: RequestMetadata): Promise<void> {
    const revoked = await this.sessions.revokeAllForUser(user.id);
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.logout_all',
      entityType: 'user',
      entityId: user.id,
      metadata: { sessions: revoked.length },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  async listSessions(user: AuthUser): Promise<SessionDto[]> {
    const sessions = await this.sessions.listSessions(user.id);
    return sessions.map((session) => ({
      id: session.id,
      deviceName: session.deviceName,
      ipAddress: session.ipAddress,
      createdAt: session.createdAt.toISOString(),
      lastUsedAt: session.lastUsedAt?.toISOString() ?? null,
      isCurrent: session.id === user.sessionId,
    }));
  }

  async revokeSession(user: AuthUser, sessionId: string, meta: RequestMetadata): Promise<void> {
    if (!(await this.sessions.revokeSession(user.id, sessionId))) {
      throw ApiException.notFound('Session not found');
    }
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.session_revoked',
      entityType: 'session',
      entityId: sessionId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  // ---------------------------------------------------------------------------------------------
  // E-mail verification
  // ---------------------------------------------------------------------------------------------

  async verifyEmail(token: string, meta: RequestMetadata): Promise<void> {
    const userId = await this.prisma.$transaction(async (tx) => {
      const consumed = await this.tokens.consume(token, AuthTokenType.EMAIL_VERIFICATION, tx);
      await tx.user.updateMany({
        where: { id: consumed.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      // Confirming the address activates accounts that were waiting for it.
      await tx.user.updateMany({
        where: { id: consumed.userId, status: UserStatus.PENDING_VERIFICATION },
        data: { status: UserStatus.ACTIVE },
      });
      return consumed.userId;
    });
    await this.accountState.invalidate(userId);
    await this.audit.log({
      actorId: userId,
      action: 'auth.email_verified',
      entityType: 'user',
      entityId: userId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  async resendVerification(user: AuthUser): Promise<void> {
    if (user.emailVerified) return;
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        email: true,
        profile: { select: { displayName: true } },
        settings: { select: { language: true } },
      },
    });
    if (!row) return;
    const token = await this.tokens.issue(
      user.id,
      AuthTokenType.EMAIL_VERIFICATION,
      this.config.auth.emailVerificationTtlHours * HOUR_MS,
    );
    await this.mail.send('verify-email', row.email, row.settings?.language, {
      token,
      displayName: row.profile?.displayName ?? '',
      expiresInHours: String(this.config.auth.emailVerificationTtlHours),
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Passwords
  // ---------------------------------------------------------------------------------------------

  /**
   * Always resolves the same way. The mail work runs after the response so the latency does not
   * depend on whether the address belongs to an account.
   */
  forgotPassword(email: string): void {
    void this.sendResetMail(normalizeEmail(email)).catch((error: unknown) => {
      this.logger.error(
        `forgot-password processing failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private async sendResetMail(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        status: true,
        profile: { select: { displayName: true } },
        settings: { select: { language: true } },
      },
    });
    if (!user || user.status === UserStatus.DELETED) return;
    const recent = await this.prisma.authToken.findFirst({
      where: {
        userId: user.id,
        type: AuthTokenType.PASSWORD_RESET,
        usedAt: null,
        createdAt: { gt: new Date(Date.now() - RESET_MAIL_COOLDOWN_MS) },
      },
      select: { id: true },
    });
    if (recent) return;
    const token = await this.tokens.issue(
      user.id,
      AuthTokenType.PASSWORD_RESET,
      this.config.auth.passwordResetTtlMinutes * MINUTE_MS,
    );
    await this.mail.send('reset-password', email, user.settings?.language, {
      token,
      displayName: user.profile?.displayName ?? '',
      expiresInMinutes: String(this.config.auth.passwordResetTtlMinutes),
    });
  }

  async resetPassword(token: string, newPassword: string, meta: RequestMetadata): Promise<void> {
    const peeked = await this.tokens.peek(token, AuthTokenType.PASSWORD_RESET);
    const user = await this.prisma.user.findUnique({
      where: { id: peeked.userId },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        status: true,
        profile: { select: { displayName: true } },
        settings: { select: { language: true } },
      },
    });
    if (!user || user.status === UserStatus.DELETED) {
      throw ApiException.badRequest(
        'This link is invalid or was already used',
        ErrorCode.TOKEN_INVALID,
      );
    }
    assertPasswordPolicy(newPassword, { email: user.email, username: user.username });
    const passwordHash = await this.passwords.hash(newPassword);

    const revoked = await this.prisma.$transaction(async (tx) => {
      const consumed = await this.tokens.consume(token, AuthTokenType.PASSWORD_RESET, tx);
      await tx.user.update({
        where: { id: consumed.userId },
        data: { passwordHash },
      });
      // Receiving the link proves control of the inbox.
      await tx.user.updateMany({
        where: { id: consumed.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      await tx.user.updateMany({
        where: { id: consumed.userId, status: UserStatus.PENDING_VERIFICATION },
        data: { status: UserStatus.ACTIVE },
      });
      await tx.authToken.deleteMany({
        where: { userId: consumed.userId, type: AuthTokenType.PASSWORD_RESET, usedAt: null },
      });
      return this.sessions.revokeAllForUser(consumed.userId, { executor: tx });
    });
    await this.accountState.invalidate(user.id);
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.password_reset',
      entityType: 'user',
      entityId: user.id,
      metadata: { sessionsRevoked: revoked.length },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    await this.mail.send('security-alert', user.email, user.settings?.language, {
      variant: 'password-changed',
      displayName: user.profile?.displayName ?? '',
    });
  }

  async changePassword(
    user: AuthUser,
    dto: ChangePasswordDto,
    meta: RequestMetadata,
  ): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        email: true,
        username: true,
        passwordHash: true,
        profile: { select: { displayName: true } },
        settings: { select: { language: true } },
      },
    });
    if (!(await this.passwords.verify(row.passwordHash, dto.currentPassword))) {
      await this.audit.log({
        actorId: user.id,
        actorRole: user.role,
        action: 'auth.password_change_failed',
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw ApiException.forbidden('Current password is incorrect', ErrorCode.INVALID_CREDENTIALS);
    }
    assertPasswordPolicy(dto.newPassword, { email: row.email, username: row.username });
    if (dto.newPassword === dto.currentPassword) {
      throw new ApiException(
        400,
        ErrorCode.WEAK_PASSWORD,
        'Password does not meet the requirements',
        [{ field: 'newPassword', message: 'must differ from the current password' }],
      );
    }
    const passwordHash = await this.passwords.hash(dto.newPassword);
    const revoked = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      return this.sessions.revokeAllForUser(user.id, {
        exceptSessionId: user.sessionId,
        executor: tx,
      });
    });
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.password_changed',
      entityType: 'user',
      entityId: user.id,
      metadata: { sessionsRevoked: revoked.length },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    await this.mail.send('security-alert', row.email, row.settings?.language, {
      variant: 'password-changed',
      displayName: row.profile?.displayName ?? '',
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Username availability
  // ---------------------------------------------------------------------------------------------

  async usernameAvailability(raw: string): Promise<UsernameAvailabilityDto> {
    const checked = checkUsername(raw);
    if (!checked.valid) return { available: false, reason: checked.reason };
    const existing = await this.prisma.user.findUnique({
      where: { username: checked.username },
      select: { id: true },
    });
    return existing ? { available: false, reason: 'TAKEN' } : { available: true };
  }
}

function toTokensDto(tokens: {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: 'Bearer';
}): AuthTokensDto {
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn: tokens.expiresIn,
    tokenType: tokens.tokenType,
  };
}

function emailTakenError(): ApiException {
  return ApiException.conflict('This email address is already registered', ErrorCode.EMAIL_TAKEN, [
    { field: 'email', message: 'already registered' },
  ]);
}

function usernameTakenError(): ApiException {
  return ApiException.conflict('This username is already taken', ErrorCode.USERNAME_TAKEN, [
    { field: 'username', message: 'already taken' },
  ]);
}
