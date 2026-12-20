import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { getRequestId } from '../errors/all-exceptions.filter';

/** Client metadata of the current request – attach to audit entries, sessions and moderation records. */
export interface RequestMetadata {
  ip: string | null;
  userAgent: string | null;
  requestId: string;
}

const MAX_USER_AGENT_LENGTH = 300;

export function extractRequestMetadata(req: Request): RequestMetadata {
  const ua = req.headers['user-agent'];
  return {
    ip: req.ip ?? req.socket?.remoteAddress ?? null,
    userAgent: typeof ua === 'string' && ua ? ua.slice(0, MAX_USER_AGENT_LENGTH) : null,
    requestId: getRequestId(req),
  };
}

/**
 * Injects `RequestMetadata` (`ip` honours the `trust proxy` setting, `userAgent` is truncated):
 * `login(@Body() dto, @ClientMeta() meta: RequestMetadata)`.
 */
export const ClientMeta = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestMetadata =>
    extractRequestMetadata(ctx.switchToHttp().getRequest<Request>()),
);
