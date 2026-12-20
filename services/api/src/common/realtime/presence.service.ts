import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database';
import { RedisService } from '../redis/redis.service';
import { PRESENCE_TTL_MS } from './realtime.constants';

export interface PresenceState {
  online: boolean;
  lastSeenAt: Date | null;
}

const socketsKey = (userId: string) => `presence:sockets:${userId}`;
const lastSeenKey = (userId: string) => `presence:last-seen:${userId}`;
const LAST_SEEN_TTL_SECONDS = 60 * 60 * 24 * 30;

/**
 * Online state in Redis: every live socket owns a member of the sorted set `presence:sockets:<userId>`
 * whose score is its expiry time. Heartbeats push the score forward; entries of crashed instances simply
 * expire, so presence is correct across several API instances.
 */
@Injectable()
export class PresenceService {
  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  /** Registers a socket; `true` when the user just came online (first live socket). */
  async connect(userId: string, socketId: string): Promise<boolean> {
    const wasOnline = await this.isOnline(userId);
    await this.redis.client.zadd(socketsKey(userId), Date.now() + PRESENCE_TTL_MS, socketId);
    await this.redis.client.expire(socketsKey(userId), Math.ceil((PRESENCE_TTL_MS * 2) / 1000));
    return !wasOnline;
  }

  async heartbeat(userId: string, socketIds: string[]): Promise<void> {
    if (socketIds.length === 0) return;
    const pipeline = this.redis.client.pipeline();
    const expiresAt = Date.now() + PRESENCE_TTL_MS;
    for (const id of socketIds) pipeline.zadd(socketsKey(userId), expiresAt, id);
    pipeline.expire(socketsKey(userId), Math.ceil((PRESENCE_TTL_MS * 2) / 1000));
    await pipeline.exec();
  }

  /** Removes a socket; `true` when it was the last live one (the user went offline). */
  async disconnect(userId: string, socketId: string): Promise<boolean> {
    await this.redis.client.zrem(socketsKey(userId), socketId);
    if (await this.isOnline(userId)) return false;
    await this.redis.client.set(
      lastSeenKey(userId),
      String(Date.now()),
      'EX',
      LAST_SEEN_TTL_SECONDS,
    );
    return true;
  }

  async isOnline(userId: string): Promise<boolean> {
    const key = socketsKey(userId);
    await this.redis.client.zremrangebyscore(key, '-inf', Date.now());
    return (await this.redis.client.zcard(key)) > 0;
  }

  /** Raw state (ignores privacy settings): use `getVisible` for anything shown to other users. */
  private async raw(userIds: string[]): Promise<Map<string, PresenceState>> {
    const result = new Map<string, PresenceState>();
    if (userIds.length === 0) return result;
    const now = Date.now();
    const pipeline = this.redis.client.pipeline();
    for (const id of userIds) {
      pipeline.zremrangebyscore(socketsKey(id), '-inf', now);
      pipeline.zcard(socketsKey(id));
      pipeline.get(lastSeenKey(id));
    }
    const replies = (await pipeline.exec()) ?? [];
    userIds.forEach((id, index) => {
      const card = Number(replies[index * 3 + 1]?.[1] ?? 0);
      const lastSeen = replies[index * 3 + 2]?.[1] as string | null | undefined;
      result.set(id, {
        online: card > 0,
        lastSeenAt: lastSeen ? new Date(Number(lastSeen)) : null,
      });
    });
    return result;
  }

  /**
   * Presence as other users may see it: users with `showActivityStatus = false` always look offline and
   * never reveal a last-seen time.
   */
  async getVisible(userIds: string[]): Promise<Map<string, PresenceState>> {
    const unique = [...new Set(userIds)];
    const [raw, settings] = await Promise.all([
      this.raw(unique),
      this.prisma.userSettings.findMany({
        where: { userId: { in: unique } },
        select: { userId: true, showActivityStatus: true },
      }),
    ]);
    const hidden = new Set(settings.filter((s) => !s.showActivityStatus).map((s) => s.userId));
    const result = new Map<string, PresenceState>();
    for (const id of unique) {
      result.set(
        id,
        hidden.has(id) ? { online: false, lastSeenAt: null } : (raw.get(id) as PresenceState),
      );
    }
    return result;
  }

  async showsActivityStatus(userId: string): Promise<boolean> {
    const settings = await this.prisma.userSettings.findUnique({
      where: { userId },
      select: { showActivityStatus: true },
    });
    return settings?.showActivityStatus ?? true;
  }
}
