import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { PrismaService, type PrismaExecutor } from '../../database';
import { AuthTokenType } from '../../generated/prisma/client';
import { ApiException } from '../../common/errors';
import { generateOpaqueToken, hashToken } from './session.service';

export interface ConsumedToken {
  id: string;
  userId: string;
  newEmail: string | null;
}

/** Single-use, hashed, expiring tokens for e-mail verification, password reset and e-mail change. */
@Injectable()
export class OneTimeTokenService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a token and returns the plaintext (only its SHA-256 is stored). Earlier unused tokens of the
   * same type for the user are deleted, so only the newest link works.
   */
  async issue(
    userId: string,
    type: AuthTokenType,
    ttlMs: number,
    options: { newEmail?: string; executor?: PrismaExecutor } = {},
  ): Promise<string> {
    const executor = options.executor ?? this.prisma;
    const token = generateOpaqueToken();
    await executor.authToken.deleteMany({ where: { userId, type, usedAt: null } });
    await executor.authToken.create({
      data: {
        userId,
        type,
        tokenHash: hashToken(token),
        newEmail: options.newEmail ?? null,
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });
    return token;
  }

  /**
   * Atomically marks the token used (a conditional update – two parallel requests cannot both succeed).
   * Pass the surrounding transaction as `executor` so a later failure also un-consumes the token.
   *
   * @throws 400 `TOKEN_INVALID` (unknown, wrong type or already used) / 400 `TOKEN_EXPIRED`.
   */
  async consume(
    token: string,
    type: AuthTokenType,
    executor: PrismaExecutor = this.prisma,
  ): Promise<ConsumedToken> {
    const tokenHash = hashToken(token);
    const now = new Date();
    const claimed = await executor.authToken.updateMany({
      where: { tokenHash, type, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count === 1) {
      const row = await executor.authToken.findUniqueOrThrow({
        where: { tokenHash },
        select: { id: true, userId: true, newEmail: true },
      });
      return row;
    }
    throw await this.explainFailure(tokenHash, type, now, executor);
  }

  /** Validates a token without consuming it (e.g. to run user-specific checks before the real consume). */
  async peek(
    token: string,
    type: AuthTokenType,
  ): Promise<{ userId: string; newEmail: string | null }> {
    const tokenHash = hashToken(token);
    const now = new Date();
    const row = await this.prisma.authToken.findFirst({
      where: { tokenHash, type, usedAt: null, expiresAt: { gt: now } },
      select: { userId: true, newEmail: true },
    });
    if (!row) throw await this.explainFailure(tokenHash, type, now, this.prisma);
    return row;
  }

  private async explainFailure(
    tokenHash: string,
    type: AuthTokenType,
    now: Date,
    executor: PrismaExecutor,
  ): Promise<ApiException> {
    const existing = await executor.authToken.findUnique({
      where: { tokenHash },
      select: { type: true, usedAt: true, expiresAt: true },
    });
    if (existing && existing.type === type && !existing.usedAt && existing.expiresAt <= now) {
      return ApiException.badRequest('This link has expired', ErrorCode.TOKEN_EXPIRED);
    }
    return ApiException.badRequest(
      'This link is invalid or was already used',
      ErrorCode.TOKEN_INVALID,
    );
  }
}
