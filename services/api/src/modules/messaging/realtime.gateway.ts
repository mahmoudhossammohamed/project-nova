import { Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from '@nestjs/websockets';
import {
  ClientEvents,
  ErrorCode,
  REALTIME_NAMESPACE,
  ServerEvents,
  type PresenceEvent,
  type SocketAck,
  type TypingEvent,
} from '@nova/shared-contracts';
import type { Namespace, Socket } from 'socket.io';
import { z } from 'zod';
import { AccessTokenService, AccountStateService } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { RelationshipsService } from '../../common/privacy';
import {
  DELIVERY_ACK_TIMEOUT_MS,
  PRESENCE_HEARTBEAT_MS,
  PresenceService,
  RealtimeService,
  presenceRoom,
  userRoom,
} from '../../common/realtime';
import { PrismaService } from '../../database';
import { UserStatus } from '../../generated/prisma/client';
import { ConversationsService } from './conversations.service';
import { MESSAGE_BODY_MAX } from './dto/messaging.dto';
import { MessagesService } from './messages.service';

const TYPING_EXPIRY_MS = 6_000;
const MAX_WATCHED_USERS = 100;
const SEND_WINDOW_MS = 10_000;
const SEND_LIMIT_PER_WINDOW = 30;

const uuid = z.string().uuid();
const sendSchema = z.object({
  conversationId: uuid,
  clientMessageId: z.string().min(1).max(64),
  type: z.enum(['TEXT', 'IMAGE', 'VIDEO', 'SHARED_VIDEO', 'SHARED_PROJECT', 'SHARED_PROFILE']),
  body: z.string().max(MESSAGE_BODY_MAX).optional(),
  uploadId: z.string().min(1).max(512).optional(),
  sharedVideoId: uuid.optional(),
  sharedProjectId: uuid.optional(),
  sharedUserId: uuid.optional(),
  replyToId: uuid.optional(),
});
const readSchema = z.object({ conversationId: uuid, upToMessageId: uuid.nullish() });
const typingSchema = z.object({ conversationId: uuid });
const watchSchema = z.object({ userIds: z.array(uuid).max(MAX_WATCHED_USERS) });

interface SocketData {
  userId: string;
  sessionId: string;
  typing: Map<string, NodeJS.Timeout>;
  watched: Set<string>;
  sendTimestamps: number[];
}
type RealtimeSocket = Socket<
  Record<string, (...args: unknown[]) => void>,
  Record<string, (...args: unknown[]) => void>,
  Record<string, never>,
  SocketData
>;

class PayloadError extends Error {}

/**
 * Socket.IO gateway of namespace `/realtime` (docs/api/WEBSOCKET.md). Every client event is
 * authorised server-side: the account must still be ACTIVE with a live session, conversations are only
 * reachable by their two participants, and nothing is ever joined on the client's say-so. Clients only
 * ever receive events through their private `user:<id>` room (and `presence:<id>` rooms they were
 * allowed to watch).
 */
@WebSocketGateway({ namespace: REALTIME_NAMESPACE })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private namespace!: Namespace;
  private heartbeat: NodeJS.Timeout | null = null;

  constructor(
    private readonly tokens: AccessTokenService,
    private readonly accountState: AccountStateService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly presence: PresenceService,
    private readonly relationships: RelationshipsService,
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
  ) {}

  afterInit(namespace: Namespace): void {
    this.namespace = namespace;
    this.realtime.attach(namespace);
    namespace.use((socket, next) => {
      this.authenticate(socket as unknown as RealtimeSocket).then(
        () => next(),
        () => next(new Error('unauthorized')),
      );
    });
    this.heartbeat = setInterval(() => void this.tick(), PRESENCE_HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  onModuleDestroy(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
  }

  private async authenticate(socket: RealtimeSocket): Promise<void> {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof token !== 'string' || token.length === 0) throw new Error('missing token');
    const payload = await this.tokens.verify(token);
    const { state, sessionRevoked } = await this.accountState.resolve(payload.sub, payload.sid);
    if (!state || state.status !== UserStatus.ACTIVE || sessionRevoked) throw new Error('inactive');
    socket.data = {
      userId: payload.sub,
      sessionId: payload.sid,
      typing: new Map(),
      watched: new Set(),
      sendTimestamps: [],
    };
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  async handleConnection(socket: RealtimeSocket): Promise<void> {
    const { userId } = socket.data;
    try {
      await socket.join(userRoom(userId));
      const cameOnline = await this.presence.connect(userId, socket.id);
      if (cameOnline) await this.broadcastPresence(userId, true);
      void this.messages
        .deliverBacklog(userId, async (view) => {
          try {
            await (socket as unknown as Socket)
              .timeout(DELIVERY_ACK_TIMEOUT_MS)
              .emitWithAck(ServerEvents.MESSAGE_NEW, view);
            return true;
          } catch {
            return false;
          }
        })
        .catch((err: unknown) => this.logger.warn(`backlog failed: ${(err as Error).message}`));
    } catch (err) {
      this.logger.warn(`connect failed: ${(err as Error).message}`);
      socket.disconnect(true);
    }
  }

  async handleDisconnect(socket: RealtimeSocket): Promise<void> {
    const data = socket.data;
    if (!data?.userId) return;
    for (const [conversationId, timer] of data.typing) {
      clearTimeout(timer);
      void this.emitTyping(data.userId, conversationId, false);
    }
    data.typing.clear();
    try {
      const wentOffline = await this.presence.disconnect(data.userId, socket.id);
      if (wentOffline) await this.broadcastPresence(data.userId, false);
    } catch (err) {
      this.logger.warn(`disconnect cleanup failed: ${(err as Error).message}`);
    }
  }

  /** Refreshes presence TTLs of local sockets and drops sockets whose account/session is no longer valid. */
  private async tick(): Promise<void> {
    try {
      await this.sweep();
    } catch (err) {
      this.logger.warn(`realtime sweep failed: ${(err as Error).message}`);
    }
  }

  async sweep(): Promise<void> {
    if (!this.namespace) return;
    const byUser = new Map<string, RealtimeSocket[]>();
    for (const socket of this.namespace.sockets.values() as Iterable<unknown>) {
      const s = socket as RealtimeSocket;
      if (!s.data?.userId) continue;
      byUser.set(s.data.userId, [...(byUser.get(s.data.userId) ?? []), s]);
    }
    for (const [userId, sockets] of byUser) {
      const valid: RealtimeSocket[] = [];
      for (const socket of sockets) {
        if (await this.isStillAllowed(socket)) valid.push(socket);
        else socket.disconnect(true);
      }
      if (valid.length > 0) {
        await this.presence.heartbeat(
          userId,
          valid.map((s) => s.id),
        );
      }
    }
  }

  private async isStillAllowed(socket: RealtimeSocket): Promise<boolean> {
    const { state, sessionRevoked } = await this.accountState.resolve(
      socket.data.userId,
      socket.data.sessionId,
    );
    return !!state && state.status === UserStatus.ACTIVE && !sessionRevoked;
  }

  // ───────────────────────────── client events ─────────────────────────────

  @SubscribeMessage(ClientEvents.MESSAGE_SEND)
  onSend(@ConnectedSocket() socket: RealtimeSocket, @MessageBody() raw: unknown) {
    return this.handle(socket, async (userId) => {
      this.throttleSend(socket);
      const payload = this.parse(sendSchema, raw);
      const { conversationId, ...dto } = payload;
      const result = await this.messages.send(userId, conversationId, dto, socket.id);
      return { message: result.message };
    });
  }

  @SubscribeMessage(ClientEvents.CONVERSATION_READ)
  onRead(@ConnectedSocket() socket: RealtimeSocket, @MessageBody() raw: unknown) {
    return this.handle(socket, async (userId) => {
      const { conversationId, upToMessageId } = this.parse(readSchema, raw);
      return this.messages.markRead(userId, conversationId, upToMessageId);
    });
  }

  @SubscribeMessage(ClientEvents.TYPING_START)
  onTypingStart(@ConnectedSocket() socket: RealtimeSocket, @MessageBody() raw: unknown) {
    return this.handle(socket, async (userId) => {
      const { conversationId } = this.parse(typingSchema, raw);
      await this.conversations.requireMembership(userId, conversationId);
      const previous = socket.data.typing.get(conversationId);
      if (previous) clearTimeout(previous);
      const timer = setTimeout(() => {
        socket.data.typing.delete(conversationId);
        void this.emitTyping(userId, conversationId, false);
      }, TYPING_EXPIRY_MS);
      timer.unref();
      socket.data.typing.set(conversationId, timer);
      await this.emitTyping(userId, conversationId, true);
      return {};
    });
  }

  @SubscribeMessage(ClientEvents.TYPING_STOP)
  onTypingStop(@ConnectedSocket() socket: RealtimeSocket, @MessageBody() raw: unknown) {
    return this.handle(socket, async (userId) => {
      const { conversationId } = this.parse(typingSchema, raw);
      await this.conversations.requireMembership(userId, conversationId);
      const timer = socket.data.typing.get(conversationId);
      if (timer) {
        clearTimeout(timer);
        socket.data.typing.delete(conversationId);
      }
      await this.emitTyping(userId, conversationId, false);
      return {};
    });
  }

  @SubscribeMessage(ClientEvents.PRESENCE_WATCH)
  onPresenceWatch(@ConnectedSocket() socket: RealtimeSocket, @MessageBody() raw: unknown) {
    return this.handle(socket, async (userId) => {
      const { userIds } = this.parse(watchSchema, raw);
      const allowed = await this.watchableUsers(userId, [...new Set(userIds)]);
      for (const id of socket.data.watched) {
        if (!allowed.includes(id)) await socket.leave(presenceRoom(id));
      }
      for (const id of allowed) await socket.join(presenceRoom(id));
      socket.data.watched = new Set(allowed);
      const states = await this.presence.getVisible(allowed);
      return {
        presence: allowed.map((id) => ({
          userId: id,
          online: states.get(id)?.online ?? false,
          lastSeenAt: states.get(id)?.lastSeenAt?.toISOString() ?? null,
        })),
      };
    });
  }

  // ───────────────────────────── helpers ─────────────────────────────

  /** Runs a handler after re-checking the account; turns every failure into a `{ ok: false }` ack. */
  private async handle<T extends object>(
    socket: RealtimeSocket,
    run: (userId: string) => Promise<T>,
  ): Promise<SocketAck<T>> {
    try {
      if (!socket.data?.userId || !(await this.isStillAllowed(socket))) {
        setImmediate(() => socket.disconnect(true)); // after the ack has been sent
        return { ok: false, code: ErrorCode.UNAUTHORIZED, message: 'unauthorized' };
      }
      return { ok: true, ...(await run(socket.data.userId)) };
    } catch (err) {
      if (err instanceof PayloadError) {
        return { ok: false, code: ErrorCode.VALIDATION_FAILED, message: err.message };
      }
      if (err instanceof ApiException) {
        return { ok: false, code: err.code, message: err.message };
      }
      this.logger.error(`realtime handler failed: ${(err as Error).message}`);
      return { ok: false, code: ErrorCode.INTERNAL_ERROR, message: 'Internal error' };
    }
  }

  private parse<S extends z.ZodType>(schema: S, raw: unknown): z.infer<S> {
    const result = schema.safeParse(raw);
    if (!result.success) {
      const issue = result.error.issues[0];
      throw new PayloadError(
        `${issue?.path.join('.') || 'payload'}: ${issue?.message ?? 'invalid'}`,
      );
    }
    return result.data;
  }

  private throttleSend(socket: RealtimeSocket): void {
    const now = Date.now();
    const recent = socket.data.sendTimestamps.filter((t) => now - t < SEND_WINDOW_MS);
    if (recent.length >= SEND_LIMIT_PER_WINDOW) {
      throw new ApiException(429, ErrorCode.RATE_LIMITED, 'You are sending messages too fast');
    }
    recent.push(now);
    socket.data.sendTimestamps = recent;
  }

  private async emitTyping(
    userId: string,
    conversationId: string,
    isTyping: boolean,
  ): Promise<void> {
    try {
      const peerId = await this.conversations.peerIdOf(conversationId, userId);
      if (await this.relationships.isBlockedEitherWay(userId, peerId)) return;
      const payload: TypingEvent = { conversationId, userId, isTyping };
      this.realtime.emitToUser(peerId, ServerEvents.TYPING, payload);
    } catch {
      // conversation gone: nothing to tell
    }
  }

  /** Only people the caller shares a conversation with or follows (and no block) may be watched. */
  private async watchableUsers(userId: string, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const [shared, following, blocked] = await Promise.all([
      this.prisma.conversationParticipant.findMany({
        where: {
          userId: { in: ids },
          conversation: { participants: { some: { userId } } },
        },
        select: { userId: true },
      }),
      this.prisma.follow.findMany({
        where: { followerId: userId, followingId: { in: ids } },
        select: { followingId: true },
      }),
      this.relationships.getBlockedUserIds(userId),
    ]);
    const ok = new Set([...shared.map((s) => s.userId), ...following.map((f) => f.followingId)]);
    for (const id of blocked) ok.delete(id);
    ok.delete(userId);
    return ids.filter((id) => ok.has(id));
  }

  private async broadcastPresence(userId: string, online: boolean): Promise<void> {
    if (!(await this.presence.showsActivityStatus(userId))) return;
    const state = (await this.presence.getVisible([userId])).get(userId);
    const payload: PresenceEvent = {
      userId,
      online,
      lastSeenAt: online ? null : (state?.lastSeenAt?.toISOString() ?? new Date().toISOString()),
    };
    this.realtime.emitToRoom(presenceRoom(userId), ServerEvents.PRESENCE_UPDATE, payload);
  }
}
