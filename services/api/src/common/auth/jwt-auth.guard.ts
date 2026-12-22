import { CanActivate, ExecutionContext, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@nova/shared-contracts';
import type { Request } from 'express';
import { UserStatus } from '../../generated/prisma/client';
import { ActivityTracker } from '../activity/activity-tracker.service';
import { ApiException } from '../errors/api-exception';
import { AccessTokenService } from './access-token.service';
import { AccountState, AccountStateService } from './account-state.service';
import { isReadOnlyStatus } from './account-status';
import {
  ALLOW_RESTRICTED_KEY,
  IS_OPTIONAL_AUTH_KEY,
  IS_PUBLIC_KEY,
  REQUIRE_VERIFIED_EMAIL_KEY,
} from './auth.decorators';
import type { AuthUser } from './auth.types';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const [scheme, token, ...rest] = header.trim().split(/\s+/);
  if (scheme?.toLowerCase() !== 'bearer' || !token || rest.length > 0) return undefined;
  return token;
}

/**
 * Global authentication guard.
 *
 *  - `@Public()` routes are untouched; `@OptionalAuth()` routes authenticate when a token is sent.
 *  - Verifies the access JWT, then loads the user's CURRENT status/role (short cache) and rejects
 *    tokens of deleted users or revoked sessions.
 *  - SUSPENDED / BANNED / PENDING_DELETION accounts only reach `@AllowRestricted()` routes
 *    (`403 ACCOUNT_SUSPENDED | ACCOUNT_BANNED | ACCOUNT_PENDING_DELETION`); PENDING_VERIFICATION and
 *    RESTRICTED accounts are read-only (`GET`/`HEAD` plus `@AllowRestricted()` routes;
 *    `403 ACCOUNT_PENDING_VERIFICATION | ACCOUNT_RESTRICTED` otherwise).
 *  - Sets `req.user` (`AuthUser`).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
    private readonly accounts: AccountStateService,
    @Optional() private readonly activity?: ActivityTracker,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const optional =
      this.reflector.getAllAndOverride<boolean>(IS_OPTIONAL_AUTH_KEY, targets) === true;
    const token = extractBearerToken(req);
    if (!token) {
      if (optional) return true;
      throw ApiException.unauthorized();
    }

    const payload = await this.tokens.verify(token);
    const { state, sessionRevoked } = await this.accounts.resolve(payload.sub, payload.sid);
    if (!state || state.status === UserStatus.DELETED) {
      throw ApiException.unauthorized('Account no longer exists', ErrorCode.UNAUTHORIZED);
    }
    if (sessionRevoked) {
      throw ApiException.unauthorized('Session has been revoked', ErrorCode.UNAUTHORIZED);
    }

    const allowRestricted =
      this.reflector.getAllAndOverride<boolean>(ALLOW_RESTRICTED_KEY, targets) === true;
    if (state.status !== UserStatus.ACTIVE && !allowRestricted) {
      // Read-only accounts may still browse; every mutating request is refused.
      const readOnlyBrowse = isReadOnlyStatus(state.status) && SAFE_METHODS.has(req.method);
      if (!readOnlyBrowse) throw this.restrictedError(state);
    }
    if (
      this.reflector.getAllAndOverride<boolean>(REQUIRE_VERIFIED_EMAIL_KEY, targets) &&
      !state.emailVerified
    ) {
      throw ApiException.forbidden(
        'Verify your e-mail address first',
        ErrorCode.EMAIL_NOT_VERIFIED,
      );
    }

    const user: AuthUser = {
      id: state.id,
      role: state.role,
      status: state.status,
      sessionId: payload.sid,
      emailVerified: state.emailVerified,
      phoneVerified: state.phoneVerified,
      mfaEnabled: state.mfaEnabled,
    };
    req.user = user;
    if (state.status === UserStatus.ACTIVE) void this.activity?.touch(user.id);
    return true;
  }

  private restrictedError(state: AccountState): ApiException {
    switch (state.status) {
      case UserStatus.PENDING_VERIFICATION:
        return ApiException.forbidden(
          'Verify your e-mail address to unlock your account',
          ErrorCode.ACCOUNT_PENDING_VERIFICATION,
        );
      case UserStatus.RESTRICTED:
        return ApiException.forbidden(
          'Your account is restricted to read-only access',
          ErrorCode.ACCOUNT_RESTRICTED,
          { reason: state.statusReason },
        );
      case UserStatus.SUSPENDED:
        return ApiException.forbidden('Your account is suspended', ErrorCode.ACCOUNT_SUSPENDED, {
          suspendedUntil: state.suspendedUntil,
          reason: state.statusReason,
        });
      case UserStatus.BANNED:
        return ApiException.forbidden('Your account has been banned', ErrorCode.ACCOUNT_BANNED, {
          reason: state.statusReason,
        });
      default:
        return ApiException.forbidden(
          'Your account is scheduled for deletion',
          ErrorCode.ACCOUNT_PENDING_DELETION,
          { deletionScheduledAt: state.deletionScheduledAt },
        );
    }
  }
}
