import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ErrorCode } from '@nova/shared-contracts';
import { createHmac } from 'node:crypto';
import type { UserRole } from '../../generated/prisma/client';
import { AppConfigService } from '../../config';
import { ApiException } from '../errors/api-exception';
import type { AccessTokenPayload } from './auth.types';

/** JWT `kid`: the first eight hex digits of a fixed label's HMAC, keyed by the signing secret. */
export function keyIdOf(secret: string): string {
  return createHmac('sha256', secret).update('nova-jwt-kid').digest('hex').slice(0, 8);
}

/**
 * Signs and verifies the short-lived HS256 access JWT (`sub`, `role`, `sid`, `iss`, `aud`, `iat`, `exp`).
 *
 * Key rotation: new tokens are always signed with `JWT_ACCESS_SECRET` and carry its HMAC-derived `kid`.
 * Tokens signed with a retired secret (`JWT_ACCESS_SECRET_PREVIOUS`) still verify until that entry is
 * removed from the configuration (after at least one access-token TTL).
 */
@Injectable()
export class AccessTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
  ) {}

  get ttlSeconds(): number {
    return this.config.jwt.accessTtlSeconds;
  }

  async sign(userId: string, role: UserRole, sessionId: string): Promise<string> {
    return this.jwt.signAsync(
      { role, sid: sessionId },
      {
        subject: userId,
        secret: this.config.jwt.accessSecret,
        algorithm: 'HS256',
        keyid: keyIdOf(this.config.jwt.accessSecret),
        issuer: this.config.jwt.issuer,
        audience: this.config.jwt.audience,
        expiresIn: this.config.jwt.accessTtlSeconds,
      },
    );
  }

  /** Throws `401 TOKEN_EXPIRED` / `401 TOKEN_INVALID`. */
  async verify(token: string): Promise<AccessTokenPayload> {
    try {
      const payload = await this.verifyWithAnyKey(token);
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
        throw new Error('malformed claims');
      }
      return payload;
    } catch (err) {
      if ((err as { name?: string }).name === 'TokenExpiredError') {
        throw ApiException.unauthorized('Access token expired', ErrorCode.TOKEN_EXPIRED);
      }
      throw ApiException.unauthorized('Invalid access token', ErrorCode.TOKEN_INVALID);
    }
  }

  private async verifyWithAnyKey(token: string): Promise<AccessTokenPayload> {
    const { accessSecret, previousSecrets } = this.config.jwt;
    const candidates = [accessSecret, ...previousSecrets];
    const kid = this.peekKeyId(token);
    // A token naming a key is only tried against that key; tokens without `kid` try every key.
    const matching = kid ? candidates.filter((secret) => keyIdOf(secret) === kid) : candidates;
    if (matching.length === 0) throw new Error('unknown signing key');
    let lastError: unknown;
    for (const secret of matching) {
      try {
        return await this.jwt.verifyAsync<AccessTokenPayload>(token, {
          secret,
          algorithms: ['HS256'],
          issuer: this.config.jwt.issuer,
          audience: this.config.jwt.audience,
        });
      } catch (err) {
        lastError = err;
        if ((err as { name?: string }).name === 'TokenExpiredError') throw err;
      }
    }
    throw lastError;
  }

  private peekKeyId(token: string): string | null {
    const [header] = token.split('.');
    if (!header) return null;
    try {
      const parsed = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as {
        kid?: unknown;
      };
      return typeof parsed.kid === 'string' ? parsed.kid : null;
    } catch {
      return null;
    }
  }
}
