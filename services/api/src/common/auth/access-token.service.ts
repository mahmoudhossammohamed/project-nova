import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ErrorCode } from '@nova/shared-contracts';
import type { UserRole } from '../../generated/prisma/client';
import { AppConfigService } from '../../config';
import { ApiException } from '../errors/api-exception';
import type { AccessTokenPayload } from './auth.types';

/** Signs and verifies the short-lived HS256 access JWT (`sub`, `role`, `sid`, `iss`, `iat`, `exp`). */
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
        issuer: this.config.jwt.issuer,
        audience: this.config.jwt.audience,
        expiresIn: this.config.jwt.accessTtlSeconds,
      },
    );
  }

  /** Throws `401 TOKEN_EXPIRED` / `401 TOKEN_INVALID`. */
  async verify(token: string): Promise<AccessTokenPayload> {
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.jwt.accessSecret,
        algorithms: ['HS256'],
        issuer: this.config.jwt.issuer,
        audience: this.config.jwt.audience,
      });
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
}
