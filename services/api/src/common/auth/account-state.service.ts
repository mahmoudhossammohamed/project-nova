import { Injectable, Logger } from '@nestjs/common';
import { UserRole, UserStatus } from '../../generated/prisma/client';
import { AppConfigService } from '../../config';
import { PrismaService } from '../../database';
import { RedisService } from '../redis/redis.service';

/** Snapshot of the account fields that drive authorisation (JSON-serialisable for the cache). */
export interface AccountState {
  id: string;
  role: UserRole;
  status: UserStatus;
  statusReason: string | null;
  suspendedUntil: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  mfaEnabled: boolean;
  deletionScheduledAt: string | null;
}

const STATE_TTL_SECONDS = 10;
const stateKey = (userId: string) => `auth:state:${userId}`;
const revokedKey = (sessionId: string) => `auth:sess-revoked:${sessionId}`;

/**
 * Source of truth for “may this token's user act right now?”. Loads the user's CURRENT status/role
 * (very short Redis cache + explicit invalidation), auto-lifts expired suspensions and tracks revoked
 * sessions so logout / password reset / bans take effect before the access token expires.
 *
 * Modules that change `status`, `role`, `suspendedUntil`, `emailVerifiedAt`, `phoneVerifiedAt` or the MFA
 * enrolment MUST call
 * `invalidate(userId)` afterwards (inside or right after the transaction).
 */
@Injectable()
export class AccountStateService {
  private readonly logger = new Logger(AccountStateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Returns the effective state (expired suspensions lifted) and whether the session was revoked. Revocation
   * markers live in Redis; while they cannot be read, or may be missing because Redis was just down, the
   * session is checked in PostgreSQL.
   */
  async resolve(
    userId: string,
    sessionId: string,
  ): Promise<{ state: AccountState | null; sessionRevoked: boolean }> {
    let cached: AccountState | null = null;
    let marked: boolean | undefined;
    if (this.redis.available) {
      try {
        const [rawState, rawRevoked] = await this.redis.client.mget(
          stateKey(userId),
          revokedKey(sessionId),
        );
        if (rawState) cached = JSON.parse(rawState) as AccountState;
        marked = rawRevoked !== null;
      } catch (err) {
        this.logger.warn(`account state cache unavailable: ${(err as Error).message}`);
      }
    }
    let state = cached ?? (await this.loadAndCache(userId));
    if (state && this.isSuspensionExpired(state)) state = await this.liftExpiredSuspension(userId);
    const markersReliable =
      marked !== undefined && this.redis.connectedFor(this.revocationTtlSeconds * 1000);
    const sessionRevoked =
      marked === true || (!markersReliable && (await this.isRevokedInDatabase(userId, sessionId)));
    return { state, sessionRevoked };
  }

  /** Uncached read straight from the database (no suspension auto-lift). */
  async load(userId: string): Promise<AccountState | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        status: true,
        statusReason: true,
        suspendedUntil: true,
        emailVerifiedAt: true,
        phoneVerifiedAt: true,
        mfaEnabled: true,
        deletionScheduledAt: true,
      },
    });
    if (!user) return null;
    return {
      id: user.id,
      role: user.role,
      status: user.status,
      statusReason: user.statusReason,
      suspendedUntil: user.suspendedUntil?.toISOString() ?? null,
      emailVerified: user.emailVerifiedAt !== null,
      phoneVerified: user.phoneVerifiedAt !== null,
      mfaEnabled: user.mfaEnabled,
      deletionScheduledAt: user.deletionScheduledAt?.toISOString() ?? null,
    };
  }

  /** Drops the cached snapshot(s) so the next request re-reads the database. */
  async invalidate(...userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    try {
      await this.redis.client.del(...userIds.map(stateKey));
    } catch (err) {
      this.logger.warn(`account state invalidation failed: ${(err as Error).message}`);
    }
  }

  /** Marks sessions (refresh families) as revoked so their still-valid access tokens stop working. */
  async markSessionsRevoked(sessionIds: string[]): Promise<void> {
    if (sessionIds.length === 0) return;
    const ttl = this.revocationTtlSeconds;
    try {
      const pipeline = this.redis.client.pipeline();
      for (const id of sessionIds) pipeline.set(revokedKey(id), '1', 'EX', ttl);
      await pipeline.exec();
    } catch (err) {
      this.logger.error(`failed to mark sessions revoked: ${(err as Error).message}`);
    }
  }

  /** Outlives every access token issued for the revoked session. */
  private get revocationTtlSeconds(): number {
    return this.config.jwt.accessTtlSeconds + 60;
  }

  /** A session (refresh-token family) is live while one of its tokens is not revoked. */
  private async isRevokedInDatabase(userId: string, sessionId: string): Promise<boolean> {
    const live = await this.prisma.refreshToken.findFirst({
      where: { familyId: sessionId, userId, revokedAt: null },
      select: { id: true },
    });
    return live === null;
  }

  private isSuspensionExpired(state: AccountState): boolean {
    return (
      state.status === UserStatus.SUSPENDED &&
      state.suspendedUntil !== null &&
      new Date(state.suspendedUntil).getTime() <= Date.now()
    );
  }

  private async loadAndCache(userId: string): Promise<AccountState | null> {
    const state = await this.load(userId);
    if (state && this.redis.available) {
      try {
        await this.redis.client.set(
          stateKey(userId),
          JSON.stringify(state),
          'EX',
          STATE_TTL_SECONDS,
        );
      } catch (err) {
        this.logger.warn(`account state cache write failed: ${(err as Error).message}`);
      }
    }
    return state;
  }

  private async liftExpiredSuspension(userId: string): Promise<AccountState | null> {
    const stillScheduled = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { deletionScheduledAt: true },
    });
    await this.prisma.user.updateMany({
      where: { id: userId, status: UserStatus.SUSPENDED, suspendedUntil: { lte: new Date() } },
      data: {
        status: stillScheduled?.deletionScheduledAt
          ? UserStatus.PENDING_DELETION
          : UserStatus.ACTIVE,
        suspendedUntil: null,
        statusReason: null,
      },
    });
    await this.invalidate(userId);
    return this.loadAndCache(userId);
  }
}
