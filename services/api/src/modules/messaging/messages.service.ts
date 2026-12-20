import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  ErrorCode,
  ServerEvents,
  type MessageStatusEvent,
  type Page,
} from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { keysetQuery, toCursorPage } from '../../common/pagination';
import { VisibilityService } from '../../common/privacy';
import { RealtimeService } from '../../common/realtime';
import { Prisma, PrismaService } from '../../database';
import { MediaPurpose, MessageType, type Message } from '../../generated/prisma/client';
import { MediaAssetsService } from '../media';
import { NotificationsService } from '../notifications/notifications.service';
import { ConversationsService } from './conversations.service';
import {
  MESSAGE_BODY_MAX,
  type MessagesQueryDto,
  type MessageViewDto,
  type SendMessageDto,
} from './dto/messaging.dto';
import { MessagePresenter, messageInclude, type MessageRow } from './message.presenter';

/** "Delete for everyone" window. */
export const DELETE_FOR_EVERYONE_WINDOW_MS = 48 * 60 * 60 * 1000;
const BACKLOG_LIMIT = 500;

export interface SendResult {
  message: MessageViewDto;
  /** `false` when the `clientMessageId` was already persisted (idempotent replay). */
  created: boolean;
}

@Injectable()
export class MessagesService implements OnModuleDestroy {
  private readonly logger = new Logger(MessagesService.name);
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversations: ConversationsService,
    private readonly presenter: MessagePresenter,
    private readonly visibility: VisibilityService,
    private readonly media: MediaAssetsService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────── send ─────────────────────────────

  /**
   * Persistence first: the message (and the denormalised conversation/unread state) is committed before
   * the caller acknowledges it; delivery to the recipient happens afterwards and never fails the send.
   */
  async send(
    senderId: string,
    conversationId: string,
    dto: SendMessageDto,
    originSocketId?: string,
  ): Promise<SendResult> {
    const mine = await this.conversations.requireMembership(senderId, conversationId);
    const existing = await this.prisma.message.findUnique({
      where: { senderId_clientMessageId: { senderId, clientMessageId: dto.clientMessageId } },
      include: messageInclude,
    });
    if (existing) return this.replay(existing, senderId, conversationId, mine.clearedAt);

    const peerId = await this.conversations.peerIdOf(conversationId, senderId);
    this.validateShape(dto);
    await this.conversations.assertCanMessage(senderId, peerId);
    await this.assertReplyTarget(dto.replyToId, conversationId, senderId, mine.clearedAt);
    await this.assertSharedTargets(senderId, dto);

    let row: MessageRow;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        const media = await this.claimMedia(senderId, dto, tx);
        const created = await tx.message.create({
          data: {
            conversationId,
            senderId,
            clientMessageId: dto.clientMessageId,
            type: dto.type,
            body: dto.body?.trim() || null,
            mediaKey: media?.key ?? null,
            mediaMeta: media
              ? ({
                  mimeType: media.mimeType,
                  sizeBytes: media.sizeBytes,
                } satisfies Prisma.InputJsonValue)
              : undefined,
            sharedVideoId: dto.type === MessageType.SHARED_VIDEO ? dto.sharedVideoId : null,
            sharedProjectId: dto.type === MessageType.SHARED_PROJECT ? dto.sharedProjectId : null,
            sharedUserId: dto.type === MessageType.SHARED_PROFILE ? dto.sharedUserId : null,
            replyToId: dto.replyToId ?? null,
          },
          include: messageInclude,
        });
        await tx.conversation.update({
          where: { id: conversationId },
          data: { lastMessageId: created.id, lastMessageAt: created.createdAt },
        });
        await tx.conversationParticipant.update({
          where: { conversationId_userId: { conversationId, userId: peerId } },
          data: { unreadCount: { increment: 1 }, hiddenAt: null },
        });
        await tx.conversationParticipant.update({
          where: { conversationId_userId: { conversationId, userId: senderId } },
          data: { hiddenAt: null },
        });
        return created;
      });
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err;
      const raced = await this.prisma.message.findUnique({
        where: { senderId_clientMessageId: { senderId, clientMessageId: dto.clientMessageId } },
        include: messageInclude,
      });
      if (!raced) throw err;
      return this.replay(raced, senderId, conversationId, mine.clearedAt);
    }

    const message = await this.presenter.toView(row, senderId, { clearedAt: mine.clearedAt });
    const delivery = this.dispatch(row, senderId, peerId, originSocketId)
      .catch((err: unknown) =>
        this.logger.error(`dispatch of message ${row.id} failed: ${(err as Error).message}`),
      )
      .finally(() => this.inflight.delete(delivery));
    this.inflight.add(delivery);
    return { message, created: true };
  }

  /** Lets running deliveries finish before Redis/Socket.IO are torn down. */
  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([...this.inflight]);
  }

  private async replay(
    row: MessageRow,
    senderId: string,
    conversationId: string,
    clearedAt: Date | null,
  ): Promise<SendResult> {
    if (row.conversationId !== conversationId) {
      throw ApiException.conflict(
        'clientMessageId was already used in another conversation',
        ErrorCode.CONFLICT,
      );
    }
    return { message: await this.presenter.toView(row, senderId, { clearedAt }), created: false };
  }

  private validateShape(dto: SendMessageDto): void {
    const fail = (message: string) => {
      throw ApiException.validation([{ field: 'type', message }]);
    };
    const body = dto.body?.trim() ?? '';
    if (body.length > MESSAGE_BODY_MAX) fail(`body must be at most ${MESSAGE_BODY_MAX} characters`);
    switch (dto.type) {
      case MessageType.TEXT:
        if (!body) fail('A text message needs a body');
        break;
      case MessageType.IMAGE:
      case MessageType.VIDEO:
        if (!dto.uploadId) fail('uploadId is required');
        break;
      case MessageType.SHARED_VIDEO:
        if (!dto.sharedVideoId) fail('sharedVideoId is required');
        break;
      case MessageType.SHARED_PROJECT:
        if (!dto.sharedProjectId) fail('sharedProjectId is required');
        break;
      case MessageType.SHARED_PROFILE:
        if (!dto.sharedUserId) fail('sharedUserId is required');
        break;
    }
  }

  private async assertReplyTarget(
    replyToId: string | undefined,
    conversationId: string,
    userId: string,
    clearedAt: Date | null,
  ): Promise<void> {
    if (!replyToId) return;
    const target = await this.prisma.message.findFirst({
      where: {
        id: replyToId,
        conversationId,
        deletedAt: null,
        deletions: { none: { userId } },
        ...(clearedAt ? { createdAt: { gt: clearedAt } } : {}),
      },
      select: { id: true },
    });
    if (!target) throw ApiException.notFound('Message to reply to not found');
  }

  /** The sender may only share what they can see themselves. */
  private async assertSharedTargets(senderId: string, dto: SendMessageDto): Promise<void> {
    if (dto.type === MessageType.SHARED_VIDEO) {
      const video = await this.prisma.video.findFirst({
        where: { AND: [{ id: dto.sharedVideoId }, this.visibility.videoVisibleWhere(senderId)] },
        select: { id: true },
      });
      if (!video) throw ApiException.notFound('Video not found');
    } else if (dto.type === MessageType.SHARED_PROJECT) {
      const project = await this.prisma.project.findFirst({
        where: {
          AND: [{ id: dto.sharedProjectId }, this.visibility.projectVisibleWhere(senderId)],
        },
        select: { id: true },
      });
      if (!project) throw ApiException.notFound('Project not found');
    } else if (dto.type === MessageType.SHARED_PROFILE) {
      const user = await this.prisma.user.findFirst({
        where: { AND: [{ id: dto.sharedUserId }, this.visibility.userVisibleWhere(senderId)] },
        select: { id: true },
      });
      if (!user) throw ApiException.notFound('User not found');
    }
  }

  private async claimMedia(senderId: string, dto: SendMessageDto, tx: Prisma.TransactionClient) {
    if (dto.type !== MessageType.IMAGE && dto.type !== MessageType.VIDEO) return null;
    return this.media.claim(
      senderId,
      dto.uploadId!,
      dto.type === MessageType.IMAGE ? MediaPurpose.CHAT_IMAGE : MediaPurpose.CHAT_VIDEO,
      tx,
    );
  }

  // ───────────────────────────── delivery ─────────────────────────────

  /** Fan-out after commit: other devices, recipient (with ack ⇒ DELIVERED) or an offline push. */
  private async dispatch(
    row: MessageRow,
    senderId: string,
    peerId: string,
    originSocketId?: string,
  ): Promise<void> {
    if (!this.realtime.attached) {
      await this.pushIfPossible(row, senderId, peerId);
      return;
    }
    const peerMember = await this.prisma.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId: row.conversationId, userId: peerId } },
      select: { clearedAt: true },
    });
    const [senderView, peerView] = await Promise.all([
      this.presenter.toView(row, senderId),
      this.presenter.toView(row, peerId, { clearedAt: peerMember?.clearedAt }),
    ]);
    this.realtime.emitToUser(senderId, ServerEvents.MESSAGE_NEW, senderView, originSocketId);
    await Promise.all([
      this.emitConversationUpdated(senderId, row.conversationId),
      this.emitConversationUpdated(peerId, row.conversationId),
      this.emitUnread(peerId),
    ]);

    const delivered = await this.realtime.emitToUserWithAck(
      peerId,
      ServerEvents.MESSAGE_NEW,
      peerView,
    );
    if (delivered) {
      await this.markDelivered(senderId, row.conversationId, [row.id]);
    } else {
      await this.pushIfPossible(row, senderId, peerId);
    }
  }

  private async pushIfPossible(row: MessageRow, senderId: string, peerId: string): Promise<void> {
    const peer = await this.prisma.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId: row.conversationId, userId: peerId } },
      select: { mutedUntil: true },
    });
    if (peer?.mutedUntil && peer.mutedUntil > new Date()) return;
    await this.notifications.notifyMessagePush({
      senderId,
      recipientId: peerId,
      conversationId: row.conversationId,
      messageId: row.id,
      type: row.type,
      body: row.body,
    });
  }

  /** Marks messages DELIVERED (once) and tells their sender. Returns the ids that changed. */
  async markDelivered(
    senderId: string,
    conversationId: string,
    messageIds: string[],
  ): Promise<string[]> {
    if (messageIds.length === 0) return [];
    const at = new Date();
    const fresh = await this.prisma.message.findMany({
      where: { id: { in: messageIds }, deliveredAt: null },
      select: { id: true },
    });
    const ids = fresh.map((m) => m.id);
    if (ids.length === 0) return [];
    await this.prisma.message.updateMany({
      where: { id: { in: ids }, deliveredAt: null },
      data: { deliveredAt: at },
    });
    this.emitStatus(senderId, conversationId, ids, 'DELIVERED', at);
    return ids;
  }

  /**
   * On connect: hands every message that arrived while the user was offline to `emit` (oldest first; it
   * resolves `true` when the client acknowledged) and marks the acknowledged ones DELIVERED.
   */
  async deliverBacklog(
    userId: string,
    emit: (view: MessageViewDto) => Promise<boolean>,
  ): Promise<number> {
    const pending = await this.prisma.message.findMany({
      where: {
        senderId: { not: userId },
        deliveredAt: null,
        deletedAt: null,
        conversation: { participants: { some: { userId } } },
        deletions: { none: { userId } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: BACKLOG_LIMIT,
      include: messageInclude,
    });
    if (pending.length === 0) return 0;
    const members = await this.prisma.conversationParticipant.findMany({
      where: { userId, conversationId: { in: [...new Set(pending.map((m) => m.conversationId))] } },
      select: { conversationId: true, clearedAt: true },
    });
    const cleared = new Map(members.map((m) => [m.conversationId, m.clearedAt]));
    const visible = pending.filter((m) => {
      const at = cleared.get(m.conversationId);
      return !at || m.createdAt > at;
    });
    const views = await this.presenter.toViews(visible, userId);
    const delivered = new Map<
      string,
      { conversationId: string; senderId: string; ids: string[] }
    >();
    for (const [index, view] of views.entries()) {
      if (!(await emit(view))) break;
      const row = visible[index]!;
      const key = `${row.conversationId}:${row.senderId}`;
      const group = delivered.get(key) ?? {
        conversationId: row.conversationId,
        senderId: row.senderId,
        ids: [],
      };
      group.ids.push(row.id);
      delivered.set(key, group);
    }
    for (const group of delivered.values()) {
      await this.markDelivered(group.senderId, group.conversationId, group.ids);
    }
    return [...delivered.values()].reduce((n, g) => n + g.ids.length, 0);
  }

  // ───────────────────────────── history ─────────────────────────────

  async history(
    userId: string,
    conversationId: string,
    query: MessagesQueryDto,
  ): Promise<Page<MessageViewDto>> {
    const mine = await this.conversations.requireMembership(userId, conversationId);
    const q = keysetQuery<Prisma.MessageWhereInput, Prisma.MessageOrderByWithRelationInput>({
      cursor: query.cursor,
      limit: query.limit,
    });
    const rows = await this.prisma.message.findMany({
      where: {
        AND: [
          {
            conversationId,
            deletions: { none: { userId } },
            ...(mine.clearedAt ? { createdAt: { gt: mine.clearedAt } } : {}),
          },
          q.where,
        ],
      },
      orderBy: q.orderBy,
      take: q.take,
      include: messageInclude,
    });
    const page = toCursorPage(rows, q, (r) => ({ time: r.createdAt, id: r.id }));
    return {
      items: await this.presenter.toViews(page.items, userId, { clearedAt: mine.clearedAt }),
      nextCursor: page.nextCursor,
    };
  }

  // ───────────────────────────── read receipts ─────────────────────────────

  async markRead(
    userId: string,
    conversationId: string,
    upToMessageId?: string | null,
  ): Promise<{ unreadCount: number }> {
    const mine = await this.conversations.requireMembership(userId, conversationId);
    let upTo = new Date();
    if (upToMessageId) {
      const target = await this.prisma.message.findFirst({
        where: { id: upToMessageId, conversationId },
        select: { createdAt: true },
      });
      if (!target) throw ApiException.notFound('Message not found');
      upTo = target.createdAt;
    }
    const at = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const unread = await tx.message.findMany({
        where: {
          conversationId,
          senderId: { not: userId },
          readAt: null,
          createdAt: { lte: upTo, ...(mine.clearedAt ? { gt: mine.clearedAt } : {}) },
        },
        select: { id: true, senderId: true, deliveredAt: true },
      });
      const ids = unread.map((m) => m.id);
      if (ids.length > 0) {
        await tx.message.updateMany({
          where: { id: { in: ids }, deliveredAt: null },
          data: { deliveredAt: at },
        });
        await tx.message.updateMany({ where: { id: { in: ids } }, data: { readAt: at } });
      }
      await tx.conversationParticipant.update({
        where: { conversationId_userId: { conversationId, userId } },
        data: { lastReadAt: at },
      });
      const unreadCount = await this.recomputeUnread(tx, conversationId, userId);
      return { ids, unreadCount, senderIds: [...new Set(unread.map((m) => m.senderId))] };
    });
    if (result.ids.length > 0) {
      for (const senderId of result.senderIds) {
        this.emitStatus(senderId, conversationId, result.ids, 'READ', at);
      }
    }
    await this.emitUnread(userId);
    await this.emitConversationUpdated(userId, conversationId);
    return { unreadCount: result.unreadCount };
  }

  /** Re-derives the denormalised counter from the messages (authoritative, transaction-safe). */
  private async recomputeUnread(
    tx: Prisma.TransactionClient,
    conversationId: string,
    userId: string,
  ): Promise<number> {
    const member = await tx.conversationParticipant.findUniqueOrThrow({
      where: { conversationId_userId: { conversationId, userId } },
      select: { clearedAt: true },
    });
    const unreadCount = await tx.message.count({
      where: {
        conversationId,
        senderId: { not: userId },
        readAt: null,
        deletedAt: null,
        deletions: { none: { userId } },
        ...(member.clearedAt ? { createdAt: { gt: member.clearedAt } } : {}),
      },
    });
    await tx.conversationParticipant.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: { unreadCount },
    });
    return unreadCount;
  }

  // ───────────────────────────── deletion ─────────────────────────────

  async remove(userId: string, messageId: string, scope: 'me' | 'everyone'): Promise<void> {
    const message = await this.prisma.message.findUnique({ where: { id: messageId } });
    if (!message) throw ApiException.notFound('Message not found');
    await this.conversations.requireMembership(userId, message.conversationId);
    if (scope === 'me') await this.removeForMe(userId, message);
    else await this.removeForEveryone(userId, message);
  }

  private async removeForMe(userId: string, message: Message): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.messageDeletion.upsert({
        where: { messageId_userId: { messageId: message.id, userId } },
        create: { messageId: message.id, userId },
        update: {},
      });
      await this.recomputeUnread(tx, message.conversationId, userId);
    });
    this.realtime.emitToUser(userId, ServerEvents.MESSAGE_DELETED, {
      conversationId: message.conversationId,
      messageId: message.id,
      scope: 'me',
    });
    await this.emitUnread(userId);
  }

  private async removeForEveryone(userId: string, message: Message): Promise<void> {
    const notDeletable = (text: string) =>
      ApiException.forbidden(text, ErrorCode.MESSAGE_NOT_DELETABLE);
    if (message.senderId !== userId) throw notDeletable('Only the sender can delete for everyone');
    if (message.deletedAt) return;
    if (Date.now() - message.createdAt.getTime() > DELETE_FOR_EVERYONE_WINDOW_MS) {
      throw notDeletable('Messages can only be deleted for everyone within 48 hours');
    }
    const peerId = await this.conversations.peerIdOf(message.conversationId, userId);
    await this.prisma.$transaction(async (tx) => {
      await tx.message.update({
        where: { id: message.id },
        data: {
          deletedAt: new Date(),
          body: null,
          mediaKey: null,
          mediaMeta: Prisma.DbNull,
          sharedVideoId: null,
          sharedProjectId: null,
          sharedUserId: null,
        },
      });
      await this.recomputeUnread(tx, message.conversationId, peerId);
    });
    await this.media.release(message.mediaKey);
    const payload = {
      conversationId: message.conversationId,
      messageId: message.id,
      scope: 'everyone',
    };
    this.realtime.emitToUser(userId, ServerEvents.MESSAGE_DELETED, payload);
    this.realtime.emitToUser(peerId, ServerEvents.MESSAGE_DELETED, payload);
    await Promise.all([
      this.emitUnread(peerId),
      this.emitConversationUpdated(userId, message.conversationId),
      this.emitConversationUpdated(peerId, message.conversationId),
    ]);
  }

  // ───────────────────────────── emit helpers ─────────────────────────────

  private emitStatus(
    toUserId: string,
    conversationId: string,
    messageIds: string[],
    status: 'DELIVERED' | 'READ',
    at: Date,
  ): void {
    const payload: MessageStatusEvent = {
      conversationId,
      messageIds,
      status,
      at: at.toISOString(),
    };
    this.realtime.emitToUser(toUserId, ServerEvents.MESSAGE_STATUS, payload);
  }

  private async emitUnread(userId: string): Promise<void> {
    if (!this.realtime.attached) return;
    const total = await this.conversations.unreadTotal(userId);
    this.realtime.emitToUser(userId, ServerEvents.UNREAD_UPDATE, { total });
  }

  private async emitConversationUpdated(userId: string, conversationId: string): Promise<void> {
    if (!this.realtime.attached) return;
    const view = await this.conversations.viewFor(userId, conversationId);
    if (view) this.realtime.emitToUser(userId, ServerEvents.CONVERSATION_UPDATED, view);
  }
}
