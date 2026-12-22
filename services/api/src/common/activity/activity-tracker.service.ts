import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database';
import { RedisService } from '../redis/redis.service';

const DAY_TTL_SECONDS = 26 * 3600;
const LAST_ACTIVE_THROTTLE_SECONDS = 300;

/** UTC calendar day (`YYYY-MM-DD`) of an instant. */
export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Records that a user was active (`UserDailyActivity` row per UTC day + `User.lastActiveAt`).
 * Called by the authentication guard for every authenticated request, so it is throttled with Redis:
 * the database is touched at most once per user and day (`user_daily_activity`) and once per five
 * minutes (`lastActiveAt`). It never throws and never delays the request (callers do not await it).
 */
@Injectable()
export class ActivityTracker {
  private readonly logger = new Logger(ActivityTracker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async touch(userId: string, now: Date = new Date()): Promise<void> {
    // Without the Redis throttle every request would write to the database; skip until it is back.
    if (!this.redis.available) return;
    try {
      const day = utcDay(now);
      const [firstToday, firstRecently] = await Promise.all([
        this.redis.client.set(`activity:day:${userId}:${day}`, '1', 'EX', DAY_TTL_SECONDS, 'NX'),
        this.redis.client.set(
          `activity:seen:${userId}`,
          '1',
          'EX',
          LAST_ACTIVE_THROTTLE_SECONDS,
          'NX',
        ),
      ]);
      if (firstToday === 'OK') await this.recordDay(userId, day);
      if (firstRecently === 'OK') {
        await this.prisma.user.updateMany({ where: { id: userId }, data: { lastActiveAt: now } });
      }
    } catch (err) {
      this.logger.warn(`activity tracking failed: ${(err as Error).message}`);
    }
  }

  /** Idempotent upsert of the (user, day) row. */
  async recordDay(userId: string, day: string): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO user_daily_activity ("userId", "day")
      SELECT u.id, ${day}::date FROM users u WHERE u.id = ${userId}::uuid
      ON CONFLICT DO NOTHING`;
  }
}
