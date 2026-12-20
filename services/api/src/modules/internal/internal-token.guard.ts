import { createHash, timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { INTERNAL_TOKEN_HEADER } from '@nova/shared-contracts';
import type { Request } from 'express';
import { ApiException } from '../../common/errors';
import { AppConfigService } from '../../config';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Compares in constant time (both sides hashed to equal length first). */
export function tokensMatch(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  return timingSafeEqual(digest(provided), digest(expected));
}

/** Authenticates worker → API callbacks with the shared `X-Internal-Token` secret. */
@Injectable()
export class InternalTokenGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers[INTERNAL_TOKEN_HEADER];
    const provided = Array.isArray(header) ? header[0] : header;
    if (!tokensMatch(provided, this.config.internalApiToken)) {
      throw ApiException.unauthorized('Invalid internal token');
    }
    return true;
  }
}
