import { Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  NOTIFICATION_GROUPS,
  NOTIFICATION_TYPE_GROUP,
  ServerEvents,
  type NotificationGroup,
  type Page,
} from '@nova/shared-contracts';
import {
  Prisma,
  UserStatus,
  type MessageType,
  type NotificationType,
} from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { ApiException } from '../../common/errors';
import { isPublicStatus, PUBLIC_USER_STATUSES } from '../../common/auth/account-status';
import { normalizeLocale } from '../../common/http/locale';
import { type NotificationsPort, type NotifyInput } from '../../common/notifications-port';
import { keysetQuery, toCursorPage } from '../../common/pagination';
import {
  mergeNotificationPrefs,
  userSummarySelect,
  UserPresenter,
  type NotificationChannelPrefsDto,
  type UserSummarySource,
} from '../../common/presenters';
import { RelationshipsService } from '../../common/privacy';
import { RealtimeService } from '../../common/realtime';
import type {
  ListNotificationsQueryDto,
  NotificationViewDto,
  UpdateNotificationPreferencesDto,
} from './dto/notification.dto';
import { messagePushBody, pushBody } from './notification-texts';
import { PushService } from './push/push.service';
import { AppConfigService } from '../../config';

/** Types whose repeats (like → unlike → like) must not produce a second notification. */
const DEDUPED_GROUPS: ReadonlySet<NotificationGroup> = new Set(['likes']);

const notificationInclude = {
  actor: { select: userSummarySelect },
} satisfies Prisma.NotificationInclude;
type NotificationRow = Prisma.NotificationGetPayload<{ include: typeof notificationInclude }>;

export interface MessagePushInput {
  recipientId: string;
  senderId: string;
  conversationId: string;
  messageId: string;
  type: MessageType;
  /** Text of a TEXT message (truncated for the push). */
  body: string | null;
}

/**
 * Notification centre: stores in-app notifications, pushes them in real time (`notification:new`,
 * `notification:unread-count`) and through FCM, honouring per-group preferences. Implements the shared
 * {@link NotificationsPort} that every other module uses to raise notifications.
 */
/** Decisions about the account itself must reach suspended / banned users (they can still read and appeal). */
const RESTRICTED_ALLOWED_TYPES: ReadonlySet<NotificationType> = new Set([
  'MODERATION',
  'VERIFICATION',
]);

@Injectable()
export class NotificationsService implements NotificationsPort {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly presenter: UserPresenter,
    private readonly relationships: RelationshipsService,
    private readonly realtime: RealtimeService,
    private readonly push: PushService,
    private readonly config: AppConfigService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Producing notifications
  // ---------------------------------------------------------------------------------------------

  async notify(input: NotifyInput): Promise<void> {
    try {
      await this.doNotify(input);
    } catch (err) {
      this.logger.error(`notify(${input.type}) failed: ${(err as Error).message}`);
    }
  }

  private async doNotify(input: NotifyInput): Promise<void> {
    const { type, recipientId, actorId = null } = input;
    if (actorId && actorId === recipientId) return;

    const recipient = await this.loadRecipient(recipientId, RESTRICTED_ALLOWED_TYPES.has(type));
    if (!recipient) return;
    if (actorId && (await this.relationships.isBlockedEitherWay(actorId, recipientId))) return;

    const group = NOTIFICATION_TYPE_GROUP[type] as NotificationGroup;
    const prefs = mergeNotificationPrefs(recipient.prefs)[group];
    if (!prefs.inApp && !prefs.push) return;

    const entityType = input.entityType ?? null;
    const entityId = input.entityId ?? null;
    const data = (input.data ?? {}) as Prisma.InputJsonObject;

    let notificationId: string | null = null;
    if (prefs.inApp) {
      if (DEDUPED_GROUPS.has(group) && actorId) {
        const existing = await this.prisma.notification.findFirst({
          where: { userId: recipientId, actorId, type, entityType, entityId },
          select: { id: true },
        });
        if (existing) return;
      }
      const row = await this.prisma.notification.create({
        data: { userId: recipientId, actorId, type, entityType, entityId, data },
        include: notificationInclude,
      });
      notificationId = row.id;
      const view = (await this.toViews([row], recipientId))[0] as NotificationViewDto;
      this.realtime.emitToUser(recipientId, ServerEvents.NOTIFICATION_NEW, view);
      await this.emitUnreadCount(recipientId);
    }

    if (prefs.push) {
      const actorName = actorId ? await this.actorName(actorId) : this.config.appName;
      await this.push.enqueue({
        userId: recipientId,
        title: this.config.appName,
        body: pushBody(type, actorName, input.data ?? {}, recipient.locale),
        data: this.pushData(type, entityType, entityId, notificationId),
      });
    }
  }

  /**
   * Push for a chat message whose recipient is offline. No in-app notification row is created (the
   * conversation list and its unread counters are the in-app surface); only the `messages.push`
   * preference applies.
   */
  async notifyMessagePush(input: MessagePushInput): Promise<void> {
    try {
      const recipient = await this.loadRecipient(input.recipientId);
      if (!recipient) return;
      if (await this.relationships.isBlockedEitherWay(input.senderId, input.recipientId)) return;
      if (!mergeNotificationPrefs(recipient.prefs).messages.push) return;
      const actorName = await this.actorName(input.senderId);
      await this.push.enqueue({
        userId: input.recipientId,
        title: actorName,
        body: messagePushBody(input.type, input.body, recipient.locale),
        data: {
          type: 'MESSAGE',
          entityType: 'conversation',
          entityId: input.conversationId,
          messageId: input.messageId,
        },
      });
    } catch (err) {
      this.logger.error(`notifyMessagePush failed: ${(err as Error).message}`);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // REST
  // ---------------------------------------------------------------------------------------------

  async list(userId: string, query: ListNotificationsQueryDto): Promise<Page<NotificationViewDto>> {
    const q = keysetQuery<
      Prisma.NotificationWhereInput,
      Prisma.NotificationOrderByWithRelationInput
    >({
      cursor: query.cursor,
      limit: query.limit,
    });
    const base = await this.visibleWhere(userId);
    const where: Prisma.NotificationWhereInput = { AND: [base, q.where] };
    if (query.unreadOnly) (where.AND as Prisma.NotificationWhereInput[]).push({ readAt: null });
    if (query.type) (where.AND as Prisma.NotificationWhereInput[]).push({ type: query.type });
    const rows = await this.prisma.notification.findMany({
      where,
      orderBy: q.orderBy,
      take: q.take,
      include: notificationInclude,
    });
    const page = toCursorPage(rows, q, (r) => ({ time: r.createdAt, id: r.id }));
    return { items: await this.toViews(page.items, userId), nextCursor: page.nextCursor };
  }

  async unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { AND: [await this.visibleWhere(userId), { readAt: null }] },
    });
  }

  async markRead(userId: string, id: string): Promise<void> {
    const owned = await this.prisma.notification.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!owned) throw ApiException.notFound('Notification not found', ErrorCode.NOT_FOUND);
    await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    await this.emitUnreadCount(userId);
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    await this.emitUnreadCount(userId);
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.notification.deleteMany({ where: { id, userId } });
    if (count === 0) throw ApiException.notFound('Notification not found', ErrorCode.NOT_FOUND);
    await this.emitUnreadCount(userId);
  }

  async getPreferences(
    userId: string,
  ): Promise<Record<NotificationGroup, NotificationChannelPrefsDto>> {
    const settings = await this.prisma.userSettings.findUnique({
      where: { userId },
      select: { notificationPrefs: true },
    });
    return mergeNotificationPrefs(settings?.notificationPrefs);
  }

  async updatePreferences(
    userId: string,
    patch: UpdateNotificationPreferencesDto,
  ): Promise<Record<NotificationGroup, NotificationChannelPrefsDto>> {
    const merged = await this.getPreferences(userId);
    for (const group of NOTIFICATION_GROUPS) {
      const change = patch[group];
      if (!change) continue;
      merged[group] = {
        inApp: change.inApp ?? merged[group].inApp,
        push: change.push ?? merged[group].push,
      };
    }
    const json = merged as unknown as Prisma.InputJsonValue;
    await this.prisma.userSettings.upsert({
      where: { userId },
      update: { notificationPrefs: json },
      create: { userId, notificationPrefs: json },
    });
    return merged;
  }

  async emitUnreadCount(userId: string): Promise<void> {
    if (!this.realtime.attached) return;
    this.realtime.emitToUser(userId, ServerEvents.NOTIFICATION_UNREAD_COUNT, {
      count: await this.unreadCount(userId),
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------------------------

  /** Notifications of blocked / inactive actors are hidden (and not counted). */
  private async visibleWhere(userId: string): Promise<Prisma.NotificationWhereInput> {
    const blocked = await this.relationships.getBlockedUserIds(userId);
    return {
      userId,
      OR: [
        { actorId: null },
        {
          actor: {
            status: { in: PUBLIC_USER_STATUSES },
            ...(blocked.length ? { id: { notIn: blocked } } : {}),
          },
        },
      ],
    };
  }

  private async toViews(rows: NotificationRow[], viewerId: string): Promise<NotificationViewDto[]> {
    const actors = rows.flatMap((r) => (r.actor ? [r.actor as UserSummarySource] : []));
    const summaries = await this.presenter.toSummary(actors, viewerId);
    const byId = new Map(summaries.map((s) => [s.id, s]));
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      actor: row.actorId ? (byId.get(row.actorId) ?? null) : null,
      entityType: row.entityType,
      entityId: row.entityId,
      data: (row.data ?? {}) as Record<string, unknown>,
      isRead: row.readAt !== null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  private async loadRecipient(
    userId: string,
    allowRestricted = false,
  ): Promise<{ prefs: unknown; locale: 'en' | 'ar' } | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        settings: { select: { notificationPrefs: true, language: true } },
      },
    });
    const deliverable =
      (user && isPublicStatus(user.status)) ||
      (allowRestricted &&
        (user?.status === UserStatus.SUSPENDED || user?.status === UserStatus.BANNED));
    if (!user || !deliverable) return null;
    return {
      prefs: user.settings?.notificationPrefs ?? {},
      locale: normalizeLocale(user.settings?.language),
    };
  }

  private async actorName(actorId: string): Promise<string> {
    const actor = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: { username: true, profile: { select: { displayName: true } } },
    });
    return actor?.profile?.displayName ?? actor?.username ?? this.config.appName;
  }

  private pushData(
    type: NotificationType,
    entityType: string | null,
    entityId: string | null,
    notificationId: string | null,
  ): Record<string, string> {
    const data: Record<string, string> = { type };
    if (entityType) data.entityType = entityType;
    if (entityId) data.entityId = entityId;
    if (notificationId) data.notificationId = notificationId;
    return data;
  }
}
