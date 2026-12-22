import { Injectable } from '@nestjs/common';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_GROUPS,
  type NotificationGroup,
} from '@nova/shared-contracts';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { PUBLIC_USER_STATUSES } from '../auth/account-status';
import { FieldEncryptionService, maskPhone, PHONE_PURPOSE } from '../crypto';
import { MediaUrlService } from '../media/media-url.service';
import { NO_RELATION, RelationshipsService } from '../privacy/relationships.service';
import { resolveUserAccess } from '../privacy/visibility.service';
import type {
  MeViewDto,
  NotificationChannelPrefsDto,
  ProfileFieldsDto,
  ProfileViewDto,
  SettingsViewDto,
  SocialLinkDto,
  UserSummaryDto,
} from './dto/user-views.dto';

/** Prisma `select` every query that feeds `UserPresenter.toSummary` must use. */
export const userSummarySelect = {
  id: true,
  username: true,
  isVerified: true,
  isPrivate: true,
  profile: { select: { displayName: true, avatarKey: true } },
} satisfies Prisma.UserSelect;
export type UserSummarySource = Prisma.UserGetPayload<{ select: typeof userSummarySelect }>;

/** Prisma `select` for `UserPresenter.toProfileView`. */
export const userProfileSelect = {
  id: true,
  username: true,
  isVerified: true,
  isPrivate: true,
  status: true,
  createdAt: true,
  profile: true,
} satisfies Prisma.UserSelect;
export type UserProfileSource = Prisma.UserGetPayload<{ select: typeof userProfileSelect }>;

/** Prisma `include` for `UserPresenter.toMeView`. */
export const userMeInclude = { profile: true, settings: true } satisfies Prisma.UserInclude;
export type UserMeSource = Prisma.UserGetPayload<{ include: typeof userMeInclude }>;

const MUTUAL_PREVIEW_SIZE = 3;

/** Normalises the `Profile.socialLinks` JSON column. */
export function parseSocialLinks(value: unknown): SocialLinkDto[] {
  if (!Array.isArray(value)) return [];
  const links: SocialLinkDto[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { platform, url } = entry as Record<string, unknown>;
    if (typeof platform === 'string' && typeof url === 'string') links.push({ platform, url });
  }
  return links;
}

/** Stored notification preferences merged over the defaults, so every group is always present. */
export function mergeNotificationPrefs(
  stored: unknown,
): Record<NotificationGroup, NotificationChannelPrefsDto> {
  const result = {} as Record<NotificationGroup, NotificationChannelPrefsDto>;
  const source =
    typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  for (const group of NOTIFICATION_GROUPS) {
    const defaults = DEFAULT_NOTIFICATION_PREFERENCES[group];
    const entry = source[group];
    const prefs =
      typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
    result[group] = {
      inApp: typeof prefs.inApp === 'boolean' ? prefs.inApp : defaults.inApp,
      push: typeof prefs.push === 'boolean' ? prefs.push : defaults.push,
    };
  }
  return result;
}

type SettingsSource = Prisma.UserSettingsGetPayload<Record<string, never>>;

export function toSettingsView(settings: SettingsSource | null): SettingsViewDto {
  return {
    language: settings?.language ?? 'en',
    theme: settings?.theme ?? 'system',
    whoCanMessage: settings?.whoCanMessage ?? 'EVERYONE',
    showActivityStatus: settings?.showActivityStatus ?? true,
    allowDownloads: settings?.allowDownloads ?? true,
    showLikedVideos: settings?.showLikedVideos ?? false,
    discoverableByEmail: settings?.discoverableByEmail ?? false,
    notificationPrefs: mergeNotificationPrefs(settings?.notificationPrefs),
    dataSaver: settings?.dataSaver ?? false,
    autoplayOnCellular: settings?.autoplayOnCellular ?? true,
    analyticsOptIn: settings?.analyticsOptIn ?? true,
  };
}

/**
 * Builds the contract view models of users (`UserSummary`, `ProfileView`, `MeView`).
 *
 * Every method resolves the viewer relations and avatar URLs in batches – pass whole lists, never call
 * it inside a loop. Records must be loaded with `userSummarySelect` / `userProfileSelect` / `userMeInclude`.
 */
@Injectable()
export class UserPresenter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationships: RelationshipsService,
    private readonly media: MediaUrlService,
    private readonly encryption: FieldEncryptionService,
  ) {}

  /**
   * `UserSummary[]` in the same order as `users`. `viewer` is included when `viewerId` is given
   * (one batched relation lookup for all users).
   */
  async toSummary(users: UserSummarySource[], viewerId?: string | null): Promise<UserSummaryDto[]> {
    if (users.length === 0) return [];
    const [urls, relations] = await Promise.all([
      this.media.urls(users.map((user) => user.profile?.avatarKey)),
      viewerId
        ? this.relationships.getRelations(
            viewerId,
            users.map((user) => user.id),
          )
        : Promise.resolve(null),
    ]);
    return users.map((user) => {
      const summary: UserSummaryDto = {
        id: user.id,
        username: user.username,
        displayName: user.profile?.displayName ?? user.username,
        avatarUrl: user.profile?.avatarKey ? (urls.get(user.profile.avatarKey) ?? null) : null,
        isVerified: user.isVerified,
        isPrivate: user.isPrivate,
      };
      if (relations) summary.viewer = { ...(relations.get(user.id) ?? NO_RELATION) };
      return summary;
    });
  }

  /** Single-user convenience wrapper around `toSummary`. */
  async toSummaryOne(user: UserSummarySource, viewerId?: string | null): Promise<UserSummaryDto> {
    const [summary] = await this.toSummary([user], viewerId);
    return summary;
  }

  /** `UserSummary` lookup by id; keeps the input order and skips unknown ids. */
  async summariesByIds(ids: string[], viewerId?: string | null): Promise<UserSummaryDto[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: userSummarySelect,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    return this.toSummary(ordered, viewerId);
  }

  /**
   * `ProfileView`. Private accounts the viewer does not follow only expose header information
   * (identity, bio, avatar, counters); detail fields and the cover are blanked and
   * `canViewContent` is `false`. Callers must already have rejected blocked / unavailable users (404).
   */
  async toProfileView(user: UserProfileSource, viewerId?: string | null): Promise<ProfileViewDto> {
    const viewer = viewerId ?? null;
    const relations = await this.relationships.getRelations(viewer, [user.id]);
    const relation = relations.get(user.id) ?? NO_RELATION;
    const access = resolveUserAccess(viewer, user, relation);
    const canViewContent = access === 'SELF' || access === 'ALLOWED';

    const profile = user.profile;
    const [avatarUrl, coverUrl, mutual] = await Promise.all([
      this.media.url(profile?.avatarKey),
      canViewContent ? this.media.url(profile?.coverKey) : Promise.resolve(null),
      this.mutualFollowers(user.id, viewer),
    ]);

    return {
      id: user.id,
      username: user.username,
      displayName: profile?.displayName ?? user.username,
      avatarUrl,
      isVerified: user.isVerified,
      isPrivate: user.isPrivate,
      ...(viewer ? { viewer: { ...relation } } : {}),
      bio: profile?.bio ?? null,
      coverUrl,
      location: canViewContent ? (profile?.location ?? null) : null,
      website: canViewContent ? (profile?.website ?? null) : null,
      professionalTitle: canViewContent ? (profile?.professionalTitle ?? null) : null,
      socialLinks: canViewContent ? parseSocialLinks(profile?.socialLinks) : [],
      skills: canViewContent ? (profile?.skills ?? []) : [],
      interests: canViewContent ? (profile?.interests ?? []) : [],
      followersCount: profile?.followersCount ?? 0,
      followingCount: profile?.followingCount ?? 0,
      videosCount: profile?.videosCount ?? 0,
      likesReceived: profile?.likesReceived ?? 0,
      createdAt: user.createdAt.toISOString(),
      canViewContent,
      mutualFollowersCount: mutual.count,
      mutualFollowersPreview: mutual.preview,
    };
  }

  /** `MeView` of the signed-in user (own data: no relations, private fields included). */
  async toMeView(user: UserMeSource): Promise<MeViewDto> {
    const profile = user.profile;
    const [avatarUrl, coverUrl] = await Promise.all([
      this.media.url(profile?.avatarKey),
      this.media.url(profile?.coverKey),
    ]);
    const profileFields: ProfileFieldsDto = {
      displayName: profile?.displayName ?? user.username,
      bio: profile?.bio ?? null,
      avatarUrl,
      coverUrl,
      location: profile?.location ?? null,
      website: profile?.website ?? null,
      professionalTitle: profile?.professionalTitle ?? null,
      socialLinks: parseSocialLinks(profile?.socialLinks),
      skills: profile?.skills ?? [],
      interests: profile?.interests ?? [],
    };
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
      status: user.status,
      emailVerified: user.emailVerifiedAt !== null,
      phoneVerified: user.phoneVerifiedAt !== null,
      phoneMasked:
        user.phoneEncrypted && user.phoneVerifiedAt
          ? maskPhone(this.encryption.decrypt(user.phoneEncrypted, PHONE_PURPOSE))
          : null,
      mfaEnabled: user.mfaEnabled,
      accountType: user.accountType,
      isPrivate: user.isPrivate,
      isVerified: user.isVerified,
      profile: profileFields,
      settings: toSettingsView(user.settings),
      deletionScheduledAt: user.deletionScheduledAt?.toISOString() ?? null,
      counts: {
        followers: profile?.followersCount ?? 0,
        following: profile?.followingCount ?? 0,
        videos: profile?.videosCount ?? 0,
        likesReceived: profile?.likesReceived ?? 0,
      },
      createdAt: user.createdAt.toISOString(),
    };
  }

  /** Active, unblocked users the viewer follows who also follow `targetId`. */
  private async mutualFollowers(
    targetId: string,
    viewerId: string | null,
  ): Promise<{ count: number; preview: UserSummaryDto[] }> {
    if (!viewerId || viewerId === targetId) return { count: 0, preview: [] };
    const where: Prisma.FollowWhereInput = {
      followingId: targetId,
      follower: {
        status: { in: PUBLIC_USER_STATUSES },
        followers: { some: { followerId: viewerId } },
        blocksMade: { none: { blockedId: viewerId } },
        blocksReceived: { none: { blockerId: viewerId } },
      },
    };
    const [count, rows] = await Promise.all([
      this.prisma.follow.count({ where }),
      this.prisma.follow.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { followerId: 'desc' }],
        take: MUTUAL_PREVIEW_SIZE,
        select: { follower: { select: userSummarySelect } },
      }),
    ]);
    const preview = await this.toSummary(
      rows.map((row) => row.follower),
      viewerId,
    );
    return { count, preview };
  }
}
