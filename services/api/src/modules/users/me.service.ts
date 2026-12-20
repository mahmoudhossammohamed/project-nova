import { Injectable } from '@nestjs/common';
import { ErrorCode, NOTIFICATION_GROUPS } from '@nova/shared-contracts';
import { AppConfigService } from '../../config';
import { isPrismaError, PrismaService } from '../../database';
import { AuthTokenType, Prisma, UserRole, UserStatus } from '../../generated/prisma/client';
import { AuditService, type RequestMetadata } from '../../common/audit';
import { AccountStateService, type AuthUser } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { normalizeLocale } from '../../common/http/locale';
import { MailService } from '../../common/mail';
import {
  mergeNotificationPrefs,
  toSettingsView,
  userMeInclude,
  UserPresenter,
  type MeViewDto,
  type SettingsViewDto,
} from '../../common/presenters';
import { normalizeEmail, normalizeUsername } from '../../common/validation';
import { OneTimeTokenService } from '../auth/one-time-token.service';
import { PasswordService } from '../auth/password.service';
import { SessionService } from '../auth/session.service';
import type {
  ChangeEmailDto,
  RegisterDeviceDto,
  UpdateProfileDto,
  UpdateSettingsDto,
} from './dto/me.dto';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Older registrations of a user are dropped beyond this many devices. */
const MAX_DEVICES_PER_USER = 20;

/** De-duplicates (case-insensitively, first spelling wins) and drops empty entries. */
export function normalizeTags(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = raw.trim().replace(/\s+/g, ' ');
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly presenter: UserPresenter,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: OneTimeTokenService,
    private readonly accountState: AccountStateService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async getMe(userId: string): Promise<MeViewDto> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: userMeInclude,
    });
    return this.presenter.toMeView(user);
  }

  // ---------------------------------------------------------------------------------------------
  // Profile / username / privacy
  // ---------------------------------------------------------------------------------------------

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<MeViewDto> {
    const data: Prisma.ProfileUpdateInput = {};
    if (dto.displayName !== undefined) data.displayName = dto.displayName;
    if (dto.bio !== undefined) data.bio = dto.bio;
    if (dto.location !== undefined) data.location = dto.location;
    if (dto.website !== undefined) data.website = dto.website;
    if (dto.professionalTitle !== undefined) data.professionalTitle = dto.professionalTitle;
    if (dto.skills !== undefined) data.skills = normalizeTags(dto.skills);
    if (dto.interests !== undefined) data.interests = normalizeTags(dto.interests);
    if (dto.socialLinks !== undefined) {
      data.socialLinks = dto.socialLinks.map((link) => ({
        platform: link.platform.trim(),
        url: link.url,
      })) as Prisma.InputJsonValue;
    }
    if (Object.keys(data).length > 0) {
      await this.prisma.profile.update({ where: { userId }, data });
    }
    return this.getMe(userId);
  }

  async updateUsername(
    user: AuthUser,
    rawUsername: string,
    meta: RequestMetadata,
  ): Promise<MeViewDto> {
    const username = normalizeUsername(rawUsername);
    const current = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { username: true },
    });
    if (current.username === username) return this.getMe(user.id);

    const taken = await this.prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (taken) throw usernameTaken();
    try {
      await this.prisma.user.update({ where: { id: user.id }, data: { username } });
    } catch (error) {
      if (isPrismaError(error, 'P2002')) throw usernameTaken();
      throw error;
    }
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'user.username_changed',
      entityType: 'user',
      entityId: user.id,
      metadata: { from: current.username, to: username },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return this.getMe(user.id);
  }

  /**
   * Switching private → public accepts every pending follow request in the same transaction (Follow rows
   * + `followersCount` / `followingCount`); requests of inactive or blocked users are cancelled instead.
   */
  async updatePrivacy(userId: string, isPrivate: boolean): Promise<MeViewDto> {
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.user.updateMany({
        where: { id: userId, isPrivate: !isPrivate },
        data: { isPrivate },
      });
      if (isPrivate || flipped.count === 0) return;

      const pending = await tx.followRequest.findMany({
        where: { targetId: userId, status: 'PENDING' },
        select: { id: true, requesterId: true, requester: { select: { status: true } } },
      });
      if (pending.length === 0) return;
      const requesterIds = pending.map((request) => request.requesterId);

      const [blocks, alreadyFollowing] = await Promise.all([
        tx.block.findMany({
          where: {
            OR: [
              { blockerId: userId, blockedId: { in: requesterIds } },
              { blockedId: userId, blockerId: { in: requesterIds } },
            ],
          },
          select: { blockerId: true, blockedId: true },
        }),
        tx.follow.findMany({
          where: { followingId: userId, followerId: { in: requesterIds } },
          select: { followerId: true },
        }),
      ]);
      const blocked = new Set(blocks.flatMap((b) => [b.blockerId, b.blockedId]));
      const following = new Set(alreadyFollowing.map((f) => f.followerId));

      const accepted = pending.filter(
        (request) =>
          request.requester.status === UserStatus.ACTIVE && !blocked.has(request.requesterId),
      );
      const rejected = pending.filter((request) => !accepted.includes(request));
      const now = new Date();
      if (accepted.length > 0) {
        await tx.followRequest.updateMany({
          where: { id: { in: accepted.map((r) => r.id) } },
          data: { status: 'ACCEPTED', respondedAt: now },
        });
        const newFollowers = accepted
          .map((request) => request.requesterId)
          .filter((id) => !following.has(id));
        if (newFollowers.length > 0) {
          await tx.follow.createMany({
            data: newFollowers.map((followerId) => ({ followerId, followingId: userId })),
            skipDuplicates: true,
          });
          await tx.profile.update({
            where: { userId },
            data: { followersCount: { increment: newFollowers.length } },
          });
          await tx.profile.updateMany({
            where: { userId: { in: newFollowers } },
            data: { followingCount: { increment: 1 } },
          });
        }
      }
      if (rejected.length > 0) {
        await tx.followRequest.updateMany({
          where: { id: { in: rejected.map((r) => r.id) } },
          data: { status: 'CANCELED', respondedAt: now },
        });
      }
    });
    return this.getMe(userId);
  }

  // ---------------------------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------------------------

  async getSettings(userId: string): Promise<SettingsViewDto> {
    return toSettingsView(await this.prisma.userSettings.findUnique({ where: { userId } }));
  }

  /** Partial update; `notificationPrefs` is merged per group / channel over the stored values. */
  async updateSettings(userId: string, dto: UpdateSettingsDto): Promise<SettingsViewDto> {
    const { notificationPrefs, ...scalars } = dto;
    const data: Prisma.UserSettingsUncheckedUpdateInput = {};
    for (const [key, value] of Object.entries(scalars)) {
      if (value !== undefined) (data as Record<string, unknown>)[key] = value;
    }
    const existing = await this.prisma.userSettings.findUnique({
      where: { userId },
      select: { notificationPrefs: true },
    });
    if (notificationPrefs) {
      const merged = mergeNotificationPrefs(existing?.notificationPrefs);
      for (const group of NOTIFICATION_GROUPS) {
        const patch = notificationPrefs[group];
        if (patch) merged[group] = { ...merged[group], ...patch };
      }
      data.notificationPrefs = merged as unknown as Prisma.InputJsonValue;
    }
    const saved = await this.prisma.userSettings.upsert({
      where: { userId },
      update: data,
      create: { ...(data as Prisma.UserSettingsUncheckedCreateInput), userId },
    });
    return toSettingsView(saved);
  }

  // ---------------------------------------------------------------------------------------------
  // E-mail change
  // ---------------------------------------------------------------------------------------------

  async requestEmailChange(
    user: AuthUser,
    dto: ChangeEmailDto,
    meta: RequestMetadata,
  ): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        email: true,
        passwordHash: true,
        profile: { select: { displayName: true } },
        settings: { select: { language: true } },
      },
    });
    if (!(await this.passwords.verify(row.passwordHash, dto.password))) {
      throw ApiException.forbidden('Password is incorrect', ErrorCode.INVALID_CREDENTIALS);
    }
    const newEmail = normalizeEmail(dto.newEmail);
    if (newEmail === row.email) {
      throw ApiException.validation([
        { field: 'newEmail', message: 'is already your email address' },
      ]);
    }
    if (await this.prisma.user.findUnique({ where: { email: newEmail }, select: { id: true } })) {
      throw ApiException.conflict(
        'This email address is already registered',
        ErrorCode.EMAIL_TAKEN,
        [{ field: 'newEmail', message: 'already registered' }],
      );
    }
    const token = await this.tokens.issue(
      user.id,
      AuthTokenType.EMAIL_CHANGE,
      this.config.auth.emailVerificationTtlHours * HOUR_MS,
      { newEmail },
    );
    const locale = row.settings?.language;
    const displayName = row.profile?.displayName ?? '';
    await this.mail.send('email-change', newEmail, locale, {
      variant: 'confirm',
      token,
      newEmail,
      displayName,
    });
    await this.mail.send('email-change', row.email, locale, {
      variant: 'notice',
      newEmail,
      displayName,
    });
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'user.email_change_requested',
      entityType: 'user',
      entityId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  /** Public (the link is opened from the mailbox): the single-use token identifies the account. */
  async confirmEmailChange(token: string, meta: RequestMetadata): Promise<void> {
    const { userId, previousEmail, newEmail, language, displayName } =
      await this.prisma.$transaction(async (tx) => {
        const consumed = await this.tokens.consume(token, AuthTokenType.EMAIL_CHANGE, tx);
        if (!consumed.newEmail) {
          throw ApiException.badRequest(
            'This link is invalid or was already used',
            ErrorCode.TOKEN_INVALID,
          );
        }
        const before = await tx.user.findUniqueOrThrow({
          where: { id: consumed.userId },
          select: {
            email: true,
            status: true,
            profile: { select: { displayName: true } },
            settings: { select: { language: true } },
          },
        });
        if (before.status === UserStatus.DELETED) {
          throw ApiException.badRequest(
            'This link is invalid or was already used',
            ErrorCode.TOKEN_INVALID,
          );
        }
        try {
          await tx.user.update({
            where: { id: consumed.userId },
            data: { email: consumed.newEmail, emailVerifiedAt: new Date() },
          });
        } catch (error) {
          if (isPrismaError(error, 'P2002')) {
            throw ApiException.conflict(
              'This email address is already registered',
              ErrorCode.EMAIL_TAKEN,
            );
          }
          throw error;
        }
        await tx.authToken.deleteMany({
          where: {
            userId: consumed.userId,
            usedAt: null,
            type: { in: [AuthTokenType.EMAIL_VERIFICATION, AuthTokenType.EMAIL_CHANGE] },
          },
        });
        return {
          userId: consumed.userId,
          previousEmail: before.email,
          newEmail: consumed.newEmail,
          language: before.settings?.language,
          displayName: before.profile?.displayName ?? '',
        };
      });
    await this.accountState.invalidate(userId);
    await this.mail.send('email-change', previousEmail, language, {
      variant: 'changed',
      newEmail,
      displayName,
    });
    await this.audit.log({
      actorId: userId,
      action: 'user.email_changed',
      entityType: 'user',
      entityId: userId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Push devices
  // ---------------------------------------------------------------------------------------------

  /** Registers (or re-assigns) an FCM token; a token can belong to one account at a time. */
  async registerDevice(userId: string, dto: RegisterDeviceDto): Promise<void> {
    const now = new Date();
    await this.prisma.deviceToken.upsert({
      where: { token: dto.token },
      update: { userId, platform: dto.platform, lastSeenAt: now },
      create: { userId, token: dto.token, platform: dto.platform, lastSeenAt: now },
    });
    const stale = await this.prisma.deviceToken.findMany({
      where: { userId },
      orderBy: { lastSeenAt: 'desc' },
      skip: MAX_DEVICES_PER_USER,
      select: { id: true },
    });
    if (stale.length > 0) {
      await this.prisma.deviceToken.deleteMany({ where: { id: { in: stale.map((d) => d.id) } } });
    }
  }

  async unregisterDevice(userId: string, token: string): Promise<void> {
    await this.prisma.deviceToken.deleteMany({ where: { userId, token } });
  }

  // ---------------------------------------------------------------------------------------------
  // Account deletion (grace period, then `AccountPurgeService`)
  // ---------------------------------------------------------------------------------------------

  /**
   * Schedules the irreversible deletion after `ACCOUNT_DELETION_GRACE_DAYS`. ACTIVE accounts become
   * `PENDING_DELETION` (hidden from everyone); suspended / banned accounts keep their status. Every session
   * is revoked; signing in again (or `POST /me/delete/cancel`) cancels the deletion.
   */
  async requestDeletion(user: AuthUser, password: string, meta: RequestMetadata): Promise<Date> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        email: true,
        passwordHash: true,
        status: true,
        role: true,
        deletionScheduledAt: true,
        profile: { select: { displayName: true } },
        settings: { select: { language: true } },
      },
    });
    if (!(await this.passwords.verify(row.passwordHash, password))) {
      throw ApiException.forbidden('Password is incorrect', ErrorCode.INVALID_CREDENTIALS);
    }
    if (row.deletionScheduledAt) return row.deletionScheduledAt;
    if (row.role === UserRole.SUPER_ADMIN) {
      const others = await this.prisma.user.count({
        where: { role: UserRole.SUPER_ADMIN, status: UserStatus.ACTIVE, id: { not: user.id } },
      });
      if (others === 0) {
        throw ApiException.conflict(
          'The last super administrator cannot delete the account',
          ErrorCode.CONFLICT,
        );
      }
    }
    const now = new Date();
    const scheduledAt = new Date(now.getTime() + this.config.accountDeletionGraceDays * DAY_MS);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          deletionRequestedAt: now,
          deletionScheduledAt: scheduledAt,
          status: row.status === UserStatus.ACTIVE ? UserStatus.PENDING_DELETION : undefined,
        },
      });
      await this.sessions.revokeAllForUser(user.id, { executor: tx });
    });
    await this.accountState.invalidate(user.id);
    await this.mail.send('account-deletion-scheduled', row.email, row.settings?.language, {
      displayName: row.profile?.displayName ?? '',
      deletionScheduledAt: scheduledAt.toISOString(),
    });
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'account.deletion_requested',
      entityType: 'user',
      entityId: user.id,
      metadata: { scheduledAt: scheduledAt.toISOString() },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return scheduledAt;
  }

  /** Idempotent: does nothing when no deletion is scheduled. */
  async cancelDeletion(user: AuthUser, meta: RequestMetadata): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        email: true,
        status: true,
        deletionScheduledAt: true,
        settings: { select: { language: true } },
        profile: { select: { displayName: true } },
      },
    });
    if (!row.deletionScheduledAt) return;
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        deletionRequestedAt: null,
        deletionScheduledAt: null,
        status: row.status === UserStatus.PENDING_DELETION ? UserStatus.ACTIVE : undefined,
      },
    });
    await this.accountState.invalidate(user.id);
    await this.mail.send(
      'account-deletion-cancelled',
      row.email,
      normalizeLocale(row.settings?.language),
      { displayName: row.profile?.displayName ?? '' },
    );
    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'account.deletion_cancelled',
      entityType: 'user',
      entityId: user.id,
      metadata: { via: 'me' },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }
}

function usernameTaken(): ApiException {
  return ApiException.conflict('This username is already taken', ErrorCode.USERNAME_TAKEN, [
    { field: 'username', message: 'already taken' },
  ]);
}
