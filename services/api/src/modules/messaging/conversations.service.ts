import { Injectable } from '@nestjs/common';
import { ErrorCode, type Page } from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { keysetQuery, toCursorPage } from '../../common/pagination';
import { UserPresenter, userSummarySelect } from '../../common/presenters';
import { RelationshipsService } from '../../common/privacy';
import { PresenceService } from '../../common/realtime';
import { Prisma, PrismaService } from '../../database';
import { isPublicStatus } from '../../common/auth/account-status';
import type { ConversationViewDto, ListConversationsQueryDto } from './dto/messaging.dto';
import { MessagePresenter, messageInclude, type MessageRow } from './message.presenter';

const SEARCH_MESSAGE_SCAN_LIMIT = 500;

const conversationInclude = (viewerId: string) =>
  ({
    participants: {
      select: {
        userId: true,
        clearedAt: true,
        hiddenAt: true,
        mutedUntil: true,
        unreadCount: true,
        user: { select: userSummarySelect },
      },
    },
    lastMessage: {
      include: {
        ...messageInclude,
        deletions: { where: { userId: viewerId }, select: { userId: true } },
      },
    },
  }) satisfies Prisma.ConversationInclude;

type ConversationRow = Prisma.ConversationGetPayload<{
  include: ReturnType<typeof conversationInclude>;
}>;

export const directKeyOf = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationships: RelationshipsService,
    private readonly users: UserPresenter,
    private readonly presence: PresenceService,
    private readonly messages: MessagePresenter,
  ) {}

  /**
   * `403 MESSAGING_NOT_ALLOWED` when a block exists, the recipient is not active or their `whoCanMessage`
   * setting excludes the sender (`FOLLOWING` = only people the recipient follows).
   */
  async assertCanMessage(senderId: string, recipientId: string): Promise<void> {
    const denied = () =>
      ApiException.forbidden('You cannot message this user', ErrorCode.MESSAGING_NOT_ALLOWED);
    if (senderId === recipientId) throw denied();
    const recipient = await this.prisma.user.findUnique({
      where: { id: recipientId },
      select: { status: true, settings: { select: { whoCanMessage: true } } },
    });
    if (!recipient || !isPublicStatus(recipient.status)) throw denied();
    if (await this.relationships.isBlockedEitherWay(senderId, recipientId)) throw denied();
    const who = recipient.settings?.whoCanMessage ?? 'EVERYONE';
    if (who === 'NOBODY') throw denied();
    if (who === 'FOLLOWING' && !(await this.relationships.isFollowing(recipientId, senderId))) {
      throw denied();
    }
  }

  /** The caller's participant row, or `404` (never reveals that a conversation exists). */
  async requireMembership(userId: string, conversationId: string) {
    const member = await this.prisma.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
    });
    if (!member) throw ApiException.notFound('Conversation not found');
    return member;
  }

  async peerIdOf(conversationId: string, userId: string): Promise<string> {
    const peer = await this.prisma.conversationParticipant.findFirst({
      where: { conversationId, userId: { not: userId } },
      select: { userId: true },
    });
    if (!peer) throw ApiException.notFound('Conversation not found');
    return peer.userId;
  }

  async getOrCreate(userId: string, otherId: string): Promise<ConversationViewDto> {
    await this.assertCanMessage(userId, otherId);
    const directKey = directKeyOf(userId, otherId);
    let conversation = await this.prisma.conversation.findUnique({
      where: { directKey },
      select: { id: true },
    });
    if (!conversation) {
      try {
        conversation = await this.prisma.conversation.create({
          data: {
            directKey,
            participants: { create: [{ userId }, { userId: otherId }] },
          },
          select: { id: true },
        });
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') throw err;
        conversation = await this.prisma.conversation.findUniqueOrThrow({
          where: { directKey },
          select: { id: true },
        });
      }
    }
    return this.get(userId, conversation.id, { allowEmpty: true });
  }

  async get(
    userId: string,
    conversationId: string,
    options: { allowEmpty?: boolean } = {},
  ): Promise<ConversationViewDto> {
    await this.requireMembership(userId, conversationId);
    const row = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: conversationInclude(userId),
    });
    if (!row) throw ApiException.notFound('Conversation not found');
    const [view] = await this.toViews([row], userId);
    if (!view) throw ApiException.notFound('Conversation not found');
    if (!options.allowEmpty && (await this.isBlocked(userId, view.participant.id))) {
      throw ApiException.notFound('Conversation not found');
    }
    return view;
  }

  /** Builds the caller's `ConversationView` (used for `conversation:updated` too). */
  async viewFor(userId: string, conversationId: string): Promise<ConversationViewDto | null> {
    const row = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: conversationInclude(userId),
    });
    if (!row) return null;
    return (await this.toViews([row], userId))[0] ?? null;
  }

  async list(userId: string, query: ListConversationsQueryDto): Promise<Page<ConversationViewDto>> {
    const q = keysetQuery<
      Prisma.ConversationWhereInput,
      Prisma.ConversationOrderByWithRelationInput
    >({ cursor: query.cursor, limit: query.limit, timeField: 'lastMessageAt' });
    const blocked = await this.relationships.getBlockedUserIds(userId);
    const and: Prisma.ConversationWhereInput[] = [
      { participants: { some: { userId, hiddenAt: null } } },
      { lastMessageId: { not: null } },
      q.where,
    ];
    if (blocked.length > 0) {
      and.push({ participants: { none: { userId: { in: blocked } } } });
    }
    if (query.q) and.push(await this.searchFilter(userId, query.q));
    const rows = await this.prisma.conversation.findMany({
      where: { AND: and },
      orderBy: q.orderBy,
      take: q.take,
      include: conversationInclude(userId),
    });
    const page = toCursorPage(rows, q, (r) => ({ time: r.lastMessageAt ?? r.createdAt, id: r.id }));
    return { items: await this.toViews(page.items, userId), nextCursor: page.nextCursor };
  }

  /** Participant name/username OR text of a message the caller can still see in their own conversations. */
  private async searchFilter(userId: string, text: string): Promise<Prisma.ConversationWhereInput> {
    const pattern = `%${escapeLike(text)}%`;
    const rows = await this.prisma.$queryRaw<Array<{ conversationId: string }>>`
      SELECT DISTINCT m."conversationId"
      FROM messages m
      JOIN conversation_participants cp
        ON cp."conversationId" = m."conversationId" AND cp."userId" = ${userId}::uuid
      WHERE m."body" ILIKE ${pattern}
        AND m."deletedAt" IS NULL
        AND (cp."clearedAt" IS NULL OR m."createdAt" > cp."clearedAt")
        AND NOT EXISTS (
          SELECT 1 FROM message_deletions d WHERE d."messageId" = m.id AND d."userId" = ${userId}::uuid
        )
      LIMIT ${SEARCH_MESSAGE_SCAN_LIMIT}`;
    return {
      OR: [
        { id: { in: rows.map((r) => r.conversationId) } },
        {
          participants: {
            some: {
              userId: { not: userId },
              user: {
                OR: [
                  { username: { contains: text, mode: 'insensitive' } },
                  { profile: { displayName: { contains: text, mode: 'insensitive' } } },
                ],
              },
            },
          },
        },
      ],
    };
  }

  /** "Delete conversation" for me: hide it and clear my history; a new message un-hides it. */
  async remove(userId: string, conversationId: string): Promise<void> {
    await this.requireMembership(userId, conversationId);
    const now = new Date();
    await this.prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: { hiddenAt: now, clearedAt: now, unreadCount: 0 },
    });
  }

  async unreadTotal(userId: string): Promise<number> {
    const blocked = await this.relationships.getBlockedUserIds(userId);
    const where: Prisma.ConversationParticipantWhereInput = { userId, hiddenAt: null };
    if (blocked.length > 0) {
      where.conversation = { participants: { none: { userId: { in: blocked } } } };
    }
    const sum = await this.prisma.conversationParticipant.aggregate({
      where,
      _sum: { unreadCount: true },
    });
    return sum._sum.unreadCount ?? 0;
  }

  private async isBlocked(userId: string, otherId: string): Promise<boolean> {
    return (await this.relationships.getBlockedUserIds(userId)).includes(otherId);
  }

  async toViews(rows: ConversationRow[], viewerId: string): Promise<ConversationViewDto[]> {
    if (rows.length === 0) return [];
    const peers = rows.flatMap((r) => {
      const peer = r.participants.find((p) => p.userId !== viewerId);
      return peer ? [peer] : [];
    });
    const summaries = await this.users.toSummary(
      peers.map((p) => p.user),
      viewerId,
    );
    const summaryById = new Map(summaries.map((s) => [s.id, s]));
    const presence = await this.presence.getVisible(peers.map((p) => p.userId));

    const lastMessages = await Promise.all(
      rows.map(async (row) => {
        const mine = row.participants.find((p) => p.userId === viewerId);
        let last: MessageRow | null = row.lastMessage;
        if (
          last &&
          (row.lastMessage!.deletions.length > 0 ||
            (mine?.clearedAt && last.createdAt <= mine.clearedAt))
        ) {
          last = await this.latestVisible(row.id, viewerId, mine?.clearedAt ?? null);
        }
        return last ? this.messages.toView(last, viewerId, { clearedAt: mine?.clearedAt }) : null;
      }),
    );

    const views: ConversationViewDto[] = [];
    rows.forEach((row, index) => {
      const mine = row.participants.find((p) => p.userId === viewerId);
      const peer = row.participants.find((p) => p.userId !== viewerId);
      const summary = peer ? summaryById.get(peer.userId) : undefined;
      if (!mine || !peer || !summary) return;
      const state = presence.get(peer.userId);
      views.push({
        id: row.id,
        participant: {
          ...summary,
          isOnline: state?.online ?? false,
          lastSeenAt: state?.lastSeenAt?.toISOString() ?? null,
        },
        lastMessage: lastMessages[index] ?? null,
        unreadCount: mine.unreadCount,
        updatedAt: (row.lastMessageAt ?? row.createdAt).toISOString(),
      });
    });
    return views;
  }

  private latestVisible(conversationId: string, userId: string, clearedAt: Date | null) {
    return this.prisma.message.findFirst({
      where: {
        conversationId,
        deletions: { none: { userId } },
        ...(clearedAt ? { createdAt: { gt: clearedAt } } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: messageInclude,
    });
  }
}
