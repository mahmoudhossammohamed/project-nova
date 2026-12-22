import { ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import { ApiException } from '../errors/api-exception';

export const THROTTLE_PRESET_KEY = 'nova:throttle-preset';
export type ThrottlePresetName = 'auth' | 'sensitive' | 'report' | 'events';

/**
 * Selects a stricter rate-limit preset for a route/controller (replaces the global default):
 *  - `auth`      – public credential endpoints (limit per IP), `THROTTLE_AUTH_*`
 *  - `sensitive` – account-changing actions of a signed-in user (limit per user), `THROTTLE_SENSITIVE_*`
 *  - `report`    – abuse reports (limit per user), `THROTTLE_REPORT_*`
 *  - `events`    – public analytics ingestion (limit per user, else per IP), `THROTTLE_EVENTS_*`
 * Use `@SkipThrottle()` from `@nestjs/throttler` to opt a route out entirely.
 */
export const ThrottlePreset = (name: ThrottlePresetName) => SetMetadata(THROTTLE_PRESET_KEY, name);

const reflector = new Reflector();

/** The preset (if any) selected for the route being executed. */
export function getThrottlePreset(context: ExecutionContext): ThrottlePresetName | undefined {
  return reflector.getAllAndOverride<ThrottlePresetName | undefined>(THROTTLE_PRESET_KEY, [
    context.getHandler(),
    context.getClass(),
  ]);
}

/**
 * Global throttler: key = signed-in user id when authenticated (the JWT guard runs first), otherwise
 * the client IP. Exceeding a limit produces `429 RATE_LIMITED` with `Retry-After`.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const userId = (req.user as { id?: string } | undefined)?.id;
    if (userId) return `u:${userId}`;
    return `ip:${await super.getTracker(req)}`;
  }

  protected override async throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    throw ApiException.tooManyRequests(detail.timeToBlockExpire || detail.timeToExpire);
  }
}
