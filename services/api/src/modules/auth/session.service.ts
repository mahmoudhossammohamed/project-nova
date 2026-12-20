import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AppConfigService } from '../../config';
import { PrismaService, type PrismaExecutor } from '../../database';
import { UserRole, UserStatus } from '../../generated/prisma/client';
import { AuditService } from '../../common/audit';
import { AccessTokenService, AccountStateService } from '../../common/auth';
import { ApiException } from '../../common/errors';
import type { RequestMetadata } from '../../common/audit';

export type RotationDecision = 'ROTATE' | 'REUSED' | 'REVOKED' | 'EXPIRED';

/** 256-bit opaque token, base64url (43 chars). */
export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Tokens are only ever stored as SHA-256 hex digests. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Decides what a presented refresh token means (pure function – the core of reuse detection):
 *
 *  - `REUSED`  the row was already rotated (`replacedById` set) – a legitimate client always holds the
 *              newest token, so this is a replay ⇒ the whole family is revoked;
 *  - `REVOKED` revoked without being rotated (logout, password change…) ⇒ plain 401;
 *  - `EXPIRED` past `expiresAt`;
 *  - `ROTATE`  valid.
 */
export function decideRotation(
  row: { revokedAt: Date | null; replacedById: string | null; expiresAt: Date },
  now: Date,
): RotationDecision {
  if (row.replacedById !== null) return 'REUSED';
  if (row.revokedAt !== null) return 'REVOKED';
  if (row.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return 'ROTATE';
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: 'Bearer';
}

export interface SessionPrincipal {
  id: string;
  role: UserRole;
}

export interface SessionInfo {
  id: string;
  deviceName: string | null;
  ipAddress: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
}

/** Thrown inside the rotation transaction to roll it back when another request won the race. */
class RotationRaceError extends Error {}

/**
 * Sessions = refresh-token families. Every refresh rotates the token (new row, old row marked
 * `replacedById`), presenting an already-rotated token revokes the whole family.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly accessTokens: AccessTokenService,
    private readonly accountState: AccountStateService,
    private readonly audit: AuditService,
  ) {}

  /** Starts a new session (new family) and returns the token pair. */
  async createSession(
    user: SessionPrincipal,
    meta: RequestMetadata,
    deviceName?: string | null,
    executor: PrismaExecutor = this.prisma,
  ): Promise<IssuedTokens> {
    const familyId = randomUUID();
    const refreshToken = generateOpaqueToken();
    await executor.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: hashToken(refreshToken),
        expiresAt: this.newExpiry(),
        userAgent: meta.userAgent,
        ipAddress: meta.ip,
        deviceName: deviceName?.trim().slice(0, 100) || null,
      },
    });
    return this.buildTokens(user, familyId, refreshToken);
  }

  /** Rotates `presentedToken`; see `decideRotation` for the failure modes. */
  async rotate(presentedToken: string, meta: RequestMetadata): Promise<IssuedTokens> {
    const now = new Date();
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(presentedToken) },
      include: { user: { select: { id: true, role: true, status: true } } },
    });
    if (!row) throw invalidToken();

    const decision = decideRotation(row, now);
    if (decision === 'REUSED') await this.handleReuse(row.familyId, row.userId, meta);
    if (decision === 'REVOKED') throw invalidToken();
    if (decision === 'EXPIRED') {
      throw ApiException.unauthorized('Refresh token expired', ErrorCode.TOKEN_EXPIRED);
    }
    if (row.user.status === UserStatus.DELETED) {
      await this.revokeFamily(row.familyId);
      throw invalidToken();
    }

    const nextToken = generateOpaqueToken();
    try {
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.refreshToken.create({
          data: {
            userId: row.userId,
            familyId: row.familyId,
            tokenHash: hashToken(nextToken),
            expiresAt: this.newExpiry(now),
            userAgent: meta.userAgent ?? row.userAgent,
            ipAddress: meta.ip ?? row.ipAddress,
            deviceName: row.deviceName,
            lastUsedAt: now,
          },
        });
        // Only one concurrent request can win the conditional update; the loser rolls back.
        const claimed = await tx.refreshToken.updateMany({
          where: { id: row.id, replacedById: null, revokedAt: null },
          data: { replacedById: created.id, revokedAt: now, lastUsedAt: now },
        });
        if (claimed.count !== 1) throw new RotationRaceError();
      });
    } catch (error) {
      if (error instanceof RotationRaceError) {
        await this.handleReuse(row.familyId, row.userId, meta);
      }
      throw error;
    }
    return this.buildTokens(row.user, row.familyId, nextToken);
  }

  /** Revokes the session that owns `refreshToken`; the token must belong to `userId`. */
  async revokeByRefreshToken(userId: string, refreshToken: string): Promise<boolean> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      select: { familyId: true, userId: true },
    });
    if (!row || row.userId !== userId) return false;
    await this.revokeFamily(row.familyId);
    return true;
  }

  /** Revokes one session of `userId`; `false` when it does not exist (or belongs to someone else). */
  async revokeSession(userId: string, sessionId: string): Promise<boolean> {
    const exists = await this.prisma.refreshToken.findFirst({
      where: { userId, familyId: sessionId },
      select: { id: true },
    });
    if (!exists) return false;
    await this.revokeFamily(sessionId);
    return true;
  }

  /** Revokes every active session of a user, optionally keeping one. Returns the revoked session ids. */
  async revokeAllForUser(
    userId: string,
    options: { exceptSessionId?: string; executor?: PrismaExecutor } = {},
  ): Promise<string[]> {
    const executor = options.executor ?? this.prisma;
    const now = new Date();
    const active = await executor.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        ...(options.exceptSessionId ? { familyId: { not: options.exceptSessionId } } : {}),
      },
      select: { familyId: true },
      distinct: ['familyId'],
    });
    const familyIds = active.map((row) => row.familyId);
    if (familyIds.length === 0) return [];
    await executor.refreshToken.updateMany({
      where: { userId, familyId: { in: familyIds }, revokedAt: null },
      data: { revokedAt: now },
    });
    await this.accountState.markSessionsRevoked(familyIds);
    return familyIds;
  }

  async listSessions(userId: string): Promise<SessionInfo[]> {
    const now = new Date();
    const tips = await this.prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, replacedById: null, expiresAt: { gt: now } },
      orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 100,
    });
    if (tips.length === 0) return [];
    const firstSeen = await this.prisma.refreshToken.groupBy({
      by: ['familyId'],
      where: { familyId: { in: tips.map((tip) => tip.familyId) } },
      _min: { createdAt: true },
    });
    const createdByFamily = new Map(
      firstSeen.map((entry) => [entry.familyId, entry._min.createdAt]),
    );
    return tips.map((tip) => ({
      id: tip.familyId,
      deviceName: tip.deviceName,
      ipAddress: tip.ipAddress,
      createdAt: createdByFamily.get(tip.familyId) ?? tip.createdAt,
      lastUsedAt: tip.lastUsedAt,
    }));
  }

  /** Marks a family revoked (idempotent) and kills its still-valid access tokens. */
  async revokeFamily(familyId: string, executor: PrismaExecutor = this.prisma): Promise<void> {
    await executor.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.accountState.markSessionsRevoked([familyId]);
  }

  private async handleReuse(
    familyId: string,
    userId: string,
    meta: RequestMetadata,
  ): Promise<never> {
    await this.revokeFamily(familyId);
    await this.audit.log({
      actorId: userId,
      action: 'auth.refresh_token_reuse',
      entityType: 'session',
      entityId: familyId,
      metadata: { requestId: meta.requestId },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    throw ApiException.unauthorized(
      'Refresh token reuse detected; please sign in again',
      ErrorCode.REFRESH_TOKEN_REUSED,
    );
  }

  private async buildTokens(
    user: SessionPrincipal,
    familyId: string,
    refreshToken: string,
  ): Promise<IssuedTokens> {
    return {
      accessToken: await this.accessTokens.sign(user.id, user.role, familyId),
      refreshToken,
      expiresIn: this.accessTokens.ttlSeconds,
      tokenType: 'Bearer',
    };
  }

  private newExpiry(from = new Date()): Date {
    return new Date(from.getTime() + this.config.auth.refreshTokenTtlDays * 24 * 3600 * 1000);
  }
}

function invalidToken(): ApiException {
  return ApiException.unauthorized('Invalid refresh token', ErrorCode.TOKEN_INVALID);
}
