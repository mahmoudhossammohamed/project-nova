import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StorageProvider } from '@nova/storage';
import { PrismaService, type PrismaTx } from '../../database';
import { Prisma, UserRole, UserStatus } from '../../generated/prisma/client';
import { AuditService } from '../../common/audit';
import { AccountStateService } from '../../common/auth';
import { RealtimeService } from '../../common/realtime';
import { STORAGE_PROVIDER } from '../../common/media';
import { RedisService } from '../../common/redis';

export type PurgeOutcome = 'deleted' | 'tombstoned' | 'skipped';

export interface PurgeResult {
  userId: string;
  outcome: PurgeOutcome;
  /** Why nothing happened (`skipped` only). */
  reason?: string;
  storage?: { prefixes: number; objects: number; failures: number };
}

interface ForeignKeyRef {
  table: string;
  column: string;
  action: string;
}

const PURGE_TX_OPTIONS = { timeout: 120_000, maxWait: 15_000 } as const;
const LOCK_TTL_MS = 10 * 60_000;

/** Comments that disappear with the user: their own comments and (recursively) every reply below them. */
const doomedComments = (userId: string) => Prisma.sql`
  RECURSIVE doomed AS (
    SELECT id, "parentId", "videoId", "authorId", "deletedAt", "moderationStatus"
    FROM comments WHERE "authorId" = ${userId}::uuid
    UNION
    SELECT c.id, c."parentId", c."videoId", c."authorId", c."deletedAt", c."moderationStatus"
    FROM comments c JOIN doomed d ON c."parentId" = d.id
  )`;

/**
 * Irreversible account purge, run by the `delete-expired-accounts` maintenance job once the grace period
 * of a deletion request has passed (see `DeleteExpiredAccountsTask`).
 *
 * In ONE transaction it
 *  1. locks the user row and re-checks eligibility,
 *  2. corrects every counter of OTHER users' content that the user contributed to (likes, saves, comments,
 *     replies, comment likes, project likes, story views, follower/following counts, report counts,
 *     hashtag usage),
 *  3. removes references that have no foreign key (notifications about the user's content, shared-profile
 *     / shared-project message references, reply targets), resolves moderation cases about the user,
 *     scrubs IP / user-agent from audit rows,
 *  4. deletes the user's conversations (both sides – a conversation with a non-existent user is useless),
 *  5. deletes the user row (DB cascades remove everything owned by the user). If rows with
 *     `ON DELETE RESTRICT` still reference the user (moderation history of staff) the row is kept as an
 *     anonymised tombstone (`status = DELETED`, PII scrubbed, no role, unusable password) and every other
 *     dependent row is removed by emulating the cascades from the catalog,
 *  6. writes an `account.purged` audit entry.
 * After the commit the storage objects of the user are deleted best-effort.
 */
@Injectable()
export class AccountPurgeService {
  private readonly logger = new Logger(AccountPurgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly accountState: AccountStateService,
    private readonly realtime: RealtimeService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  /** Purges the accounts whose grace period has passed (oldest first, at most `limit` per run). */
  async purgeDue(limit = 100, now: Date = new Date()): Promise<PurgeResult[]> {
    const due = await this.prisma.user.findMany({
      where: { deletionScheduledAt: { lte: now }, status: { not: UserStatus.DELETED } },
      orderBy: { deletionScheduledAt: 'asc' },
      select: { id: true },
      take: limit,
    });
    const results: PurgeResult[] = [];
    for (const { id } of due) {
      try {
        results.push(await this.purge(id));
      } catch (error) {
        this.logger.error(
          `Purging account ${id} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        results.push({ userId: id, outcome: 'skipped', reason: 'error' });
      }
    }
    return results;
  }

  /**
   * Purges one account. `force` skips the grace-period check (used by tests / support tooling).
   * Safe to call concurrently and repeatedly: a Redis lock serialises runs and a second call is `skipped`.
   */
  async purge(userId: string, options: { force?: boolean } = {}): Promise<PurgeResult> {
    const release = await this.redis.tryLock(`purge:${userId}`, LOCK_TTL_MS);
    if (!release) return { userId, outcome: 'skipped', reason: 'locked' };
    try {
      const artifacts: StorageArtifacts = { prefixes: [], keys: [] };
      const result = await this.prisma.$transaction(
        (tx) => this.purgeInTransaction(tx, userId, options.force === true, artifacts),
        PURGE_TX_OPTIONS,
      );
      if (result.outcome === 'skipped') return result;
      await this.accountState.invalidate(userId);
      this.realtime.disconnectUser(userId);
      return { ...result, storage: await this.deleteStorage(userId, artifacts) };
    } finally {
      await release();
    }
  }

  private async purgeInTransaction(
    tx: PrismaTx,
    userId: string,
    force: boolean,
    artifacts: StorageArtifacts,
  ): Promise<PurgeResult> {
    const locked = await tx.$queryRaw<
      Array<{ status: UserStatus; deletionScheduledAt: Date | null }>
    >`
      SELECT status, "deletionScheduledAt" FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const user = locked[0];
    if (!user) return { userId, outcome: 'skipped', reason: 'not-found' };
    if (user.status === UserStatus.DELETED)
      return { userId, outcome: 'skipped', reason: 'already-deleted' };
    if (!force && (!user.deletionScheduledAt || user.deletionScheduledAt.getTime() > Date.now())) {
      return { userId, outcome: 'skipped', reason: 'not-due' };
    }

    await this.collectStorageArtifacts(tx, userId, artifacts);
    await this.adjustCounters(tx, userId);
    await this.clearLooseReferences(tx, userId);
    await this.anonymiseAnalytics(tx, userId);
    await tx.$executeRaw`
      DELETE FROM conversations WHERE id IN (
        SELECT "conversationId" FROM conversation_participants WHERE "userId" = ${userId}::uuid)`;

    const blockers = await this.findRestrictingReferences(tx, userId);
    let outcome: PurgeOutcome;
    if (blockers.length === 0) {
      await tx.user.delete({ where: { id: userId } });
      outcome = 'deleted';
    } else {
      await this.emulateCascades(tx, userId);
      await this.tombstone(tx, userId);
      outcome = 'tombstoned';
    }
    await this.audit.logWithin(tx, {
      action: 'account.purged',
      entityType: 'user',
      entityId: userId,
      metadata: {
        outcome,
        ...(blockers.length > 0
          ? { retainedBy: blockers.map((b) => `${b.table}.${b.column}`) }
          : {}),
      },
    });
    return { userId, outcome };
  }

  // ---------------------------------------------------------------------------------------------

  /**
   * `analytics_events` has no foreign keys (append-only, survives content deletion). Unlink the user:
   * drop the user and session ids (session ids could re-identify through timing) and strip references
   * to the user from other people's events. Aggregates stay correct; nothing points back to the person.
   */
  private async anonymiseAnalytics(tx: PrismaTx, userId: string): Promise<void> {
    await tx.$executeRaw`
      UPDATE analytics_events SET "userId" = NULL, "sessionId" = NULL
      WHERE "userId" = ${userId}::uuid`;
    await tx.$executeRaw`
      UPDATE analytics_events
      SET properties = properties - 'targetUserId' - 'profileUserId'
      WHERE type IN ('follow_created', 'follow_removed', 'profile_opened')
        AND (properties->>'targetUserId' = ${userId} OR properties->>'profileUserId' = ${userId})`;
  }

  private async collectStorageArtifacts(
    tx: PrismaTx,
    userId: string,
    artifacts: StorageArtifacts,
  ): Promise<void> {
    const [videos, assets, messageMedia] = await Promise.all([
      tx.video.findMany({ where: { authorId: userId }, select: { id: true } }),
      tx.mediaAsset.findMany({ where: { ownerId: userId }, select: { key: true } }),
      tx.message.findMany({
        where: {
          mediaKey: { not: null },
          conversation: { participants: { some: { userId } } },
        },
        select: { mediaKey: true },
      }),
    ]);
    artifacts.prefixes.push(
      ...['avatars', 'covers', 'projects', 'stories', 'chat', 'verification'].map(
        (p) => `${p}/${userId}/`,
      ),
      ...videos.map((video) => `videos/${video.id}/`),
    );
    artifacts.keys.push(
      ...assets.map((asset) => asset.key),
      ...messageMedia.map((m) => m.mediaKey).filter((key): key is string => key !== null),
    );
  }

  /** Subtracts everything the user contributed to counters that live on rows which survive the purge. */
  private async adjustCounters(tx: PrismaTx, userId: string): Promise<void> {
    const id = Prisma.sql`${userId}::uuid`;
    // likes / saves given to videos (author's profile.likesReceived counts non-deleted videos only)
    await tx.$executeRaw`
      UPDATE videos v SET "likesCount" = GREATEST(v."likesCount" - l.n, 0)
      FROM (SELECT "videoId", count(*)::int AS n FROM video_likes WHERE "userId" = ${id} GROUP BY "videoId") l
      WHERE v.id = l."videoId"`;
    await tx.$executeRaw`
      UPDATE profiles p SET "likesReceived" = GREATEST(p."likesReceived" - l.n, 0)
      FROM (
        SELECT v."authorId", count(*)::int AS n
        FROM video_likes vl JOIN videos v ON v.id = vl."videoId"
        WHERE vl."userId" = ${id} AND v."deletedAt" IS NULL AND v."authorId" <> ${id}
        GROUP BY v."authorId") l
      WHERE p."userId" = l."authorId"`;
    await tx.$executeRaw`
      UPDATE videos v SET "savesCount" = GREATEST(v."savesCount" - s.n, 0)
      FROM (SELECT "videoId", count(*)::int AS n FROM video_saves WHERE "userId" = ${id} GROUP BY "videoId") s
      WHERE v.id = s."videoId"`;

    // comments (own comments + replies beneath them), reply counters and comment likes
    await tx.$executeRaw`
      WITH ${doomedComments(userId)},
      per_video AS (
        SELECT "videoId", count(*)::int AS n FROM doomed
        WHERE "deletedAt" IS NULL AND "moderationStatus" <> 'REMOVED' GROUP BY "videoId")
      UPDATE videos v SET "commentsCount" = GREATEST(v."commentsCount" - p.n, 0)
      FROM per_video p WHERE v.id = p."videoId"`;
    await tx.$executeRaw`
      WITH ${doomedComments(userId)},
      per_parent AS (
        SELECT d."parentId", count(*)::int AS n FROM doomed d
        WHERE d."parentId" IS NOT NULL AND d."authorId" = ${id}
          AND d."deletedAt" IS NULL AND d."moderationStatus" <> 'REMOVED'
          AND NOT EXISTS (SELECT 1 FROM doomed p WHERE p.id = d."parentId")
        GROUP BY d."parentId")
      UPDATE comments c SET "repliesCount" = GREATEST(c."repliesCount" - p.n, 0)
      FROM per_parent p WHERE c.id = p."parentId"`;
    await tx.$executeRaw`
      UPDATE comments c SET "likesCount" = GREATEST(c."likesCount" - l.n, 0)
      FROM (SELECT "commentId", count(*)::int AS n FROM comment_likes WHERE "userId" = ${id} GROUP BY "commentId") l
      WHERE c.id = l."commentId"`;

    await tx.$executeRaw`
      UPDATE projects p SET "likesCount" = GREATEST(p."likesCount" - l.n, 0)
      FROM (SELECT "projectId", count(*)::int AS n FROM project_likes WHERE "userId" = ${id} GROUP BY "projectId") l
      WHERE p.id = l."projectId"`;
    await tx.$executeRaw`
      UPDATE stories s SET "viewsCount" = GREATEST(s."viewsCount" - v.n, 0)
      FROM (SELECT "storyId", count(*)::int AS n FROM story_views WHERE "viewerId" = ${id} GROUP BY "storyId") v
      WHERE s.id = v."storyId"`;

    // follow graph
    await tx.$executeRaw`
      UPDATE profiles p SET "followersCount" = GREATEST(p."followersCount" - 1, 0)
      FROM follows f WHERE f."followerId" = ${id} AND p."userId" = f."followingId"`;
    await tx.$executeRaw`
      UPDATE profiles p SET "followingCount" = GREATEST(p."followingCount" - 1, 0)
      FROM follows f WHERE f."followingId" = ${id} AND p."userId" = f."followerId"`;

    // moderation: reports filed by the user disappear with the user
    await tx.$executeRaw`
      UPDATE moderation_cases mc SET "reportsCount" = GREATEST(mc."reportsCount" - r.n, 0)
      FROM (SELECT "caseId", count(*)::int AS n FROM reports WHERE "reporterId" = ${id} GROUP BY "caseId") r
      WHERE mc.id = r."caseId"`;

    // hashtag usage of the user's (non-deleted, not removed) videos
    await tx.$executeRaw`
      UPDATE hashtags h SET "videosCount" = GREATEST(h."videosCount" - c.n, 0)
      FROM (
        SELECT vh."hashtagId", count(*)::int AS n
        FROM video_hashtags vh JOIN videos v ON v.id = vh."videoId"
        WHERE v."authorId" = ${id} AND v."deletedAt" IS NULL AND v."moderationStatus" <> 'REMOVED'
        GROUP BY vh."hashtagId") c
      WHERE h.id = c."hashtagId"`;
  }

  /** References without a foreign key + moderation / audit housekeeping. */
  private async clearLooseReferences(tx: PrismaTx, userId: string): Promise<void> {
    const id = Prisma.sql`${userId}::uuid`;
    // notifications of OTHER users about this user's content (own / caused ones cascade with the user)
    await tx.$executeRaw`
      WITH ${doomedComments(userId)}
      DELETE FROM notifications n WHERE n."userId" <> ${id} AND (
        (n."entityType" = 'user' AND n."entityId" = ${userId})
        OR (n."entityType" = 'video' AND n."entityId" IN (SELECT id::text FROM videos WHERE "authorId" = ${id}))
        OR (n."entityType" = 'project' AND n."entityId" IN (SELECT id::text FROM projects WHERE "ownerId" = ${id}))
        OR (n."entityType" = 'comment' AND n."entityId" IN (SELECT id::text FROM doomed))
        OR (n."entityType" = 'conversation' AND n."entityId" IN (
              SELECT "conversationId"::text FROM conversation_participants WHERE "userId" = ${id}))
      )`;
    await tx.$executeRaw`UPDATE messages SET "sharedUserId" = NULL WHERE "sharedUserId" = ${id}`;
    await tx.$executeRaw`
      UPDATE messages SET "sharedProjectId" = NULL
      WHERE "sharedProjectId" IN (SELECT id FROM projects WHERE "ownerId" = ${id})`;
    await tx.$executeRaw`UPDATE comments SET "replyToUserId" = NULL WHERE "replyToUserId" = ${id}`;

    // open moderation cases about the user (or their content) have no subject any more
    await tx.$executeRaw`
      UPDATE moderation_cases
      SET status = 'RESOLVED', resolution = 'NO_ACTION', "activeKey" = NULL, "resolvedAt" = now(),
          "resolutionNote" = 'Closed automatically: the account was deleted'
      WHERE "targetUserId" = ${id} AND status <> 'RESOLVED'`;

    await tx.$executeRaw`
      UPDATE audit_logs SET "ipAddress" = NULL, "userAgent" = NULL
      WHERE "actorId" = ${id} OR ("entityType" = 'user' AND "entityId" = ${userId})`;
  }

  // ---------------------------------------------------------------------------------------------
  // Deleting the user row (or tombstoning it)
  // ---------------------------------------------------------------------------------------------

  private async foreignKeysToUsers(tx: PrismaTx): Promise<ForeignKeyRef[]> {
    return tx.$queryRaw<ForeignKeyRef[]>`
      SELECT con.conrelid::regclass::text AS "table", att.attname::text AS "column", con.confdeltype::text AS "action"
      FROM pg_constraint con
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
      WHERE con.contype = 'f'
        AND con.confrelid = ('"' || current_schema() || '".users')::regclass`;
  }

  /** FKs with RESTRICT / NO ACTION that still have rows pointing at the user. */
  private async findRestrictingReferences(tx: PrismaTx, userId: string): Promise<ForeignKeyRef[]> {
    const refs = (await this.foreignKeysToUsers(tx)).filter(
      (ref) => ref.action === 'r' || ref.action === 'a',
    );
    const blockers: ForeignKeyRef[] = [];
    for (const ref of refs) {
      const rows = await tx.$queryRaw<Array<{ one: number }>>(
        Prisma.sql`SELECT 1 AS one FROM ${Prisma.raw(ref.table)} WHERE ${Prisma.raw(quoteIdent(ref.column))} = ${userId}::uuid LIMIT 1`,
      );
      if (rows.length > 0) blockers.push(ref);
    }
    return blockers;
  }

  /** Does what `DELETE FROM users` would do (CASCADE / SET NULL), leaving the user row itself. */
  private async emulateCascades(tx: PrismaTx, userId: string): Promise<void> {
    for (const ref of await this.foreignKeysToUsers(tx)) {
      const column = Prisma.raw(quoteIdent(ref.column));
      const table = Prisma.raw(ref.table);
      if (ref.action === 'c') {
        await tx.$executeRaw(Prisma.sql`DELETE FROM ${table} WHERE ${column} = ${userId}::uuid`);
      } else if (ref.action === 'n') {
        await tx.$executeRaw(
          Prisma.sql`UPDATE ${table} SET ${column} = NULL WHERE ${column} = ${userId}::uuid`,
        );
      }
    }
  }

  private async tombstone(tx: PrismaTx, userId: string): Promise<void> {
    await tx.user.update({
      where: { id: userId },
      data: {
        email: `deleted-${userId}@deleted.invalid`,
        username: `deleted_${userId.replace(/-/g, '').slice(0, 16)}`,
        passwordHash: '!',
        role: UserRole.USER,
        status: UserStatus.DELETED,
        statusReason: null,
        suspendedUntil: null,
        isPrivate: true,
        isVerified: false,
        verifiedAt: null,
        emailVerifiedAt: null,
        deletionScheduledAt: null,
        lastActiveAt: null,
      },
    });
  }

  // ---------------------------------------------------------------------------------------------

  private async deleteStorage(
    userId: string,
    artifacts: StorageArtifacts,
  ): Promise<NonNullable<PurgeResult['storage']>> {
    const settled = await Promise.allSettled([
      ...artifacts.prefixes.map((prefix) => this.storage.deletePrefix(prefix)),
      ...artifacts.keys.map(async (key) => {
        await this.storage.delete(key);
        return 1;
      }),
    ]);
    let objects = 0;
    let failures = 0;
    for (const entry of settled) {
      if (entry.status === 'fulfilled') objects += entry.value;
      else {
        failures += 1;
        this.logger.warn(
          `storage cleanup for purged account ${userId} failed: ${
            entry.reason instanceof Error ? entry.reason.message : String(entry.reason)
          }`,
        );
      }
    }
    return { prefixes: artifacts.prefixes.length, objects, failures };
  }
}

interface StorageArtifacts {
  prefixes: string[];
  keys: string[];
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}
