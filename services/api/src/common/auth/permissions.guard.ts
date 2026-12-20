import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode, hasPermission, type Permission } from '@nova/shared-contracts';
import type { Request } from 'express';
import { ApiException } from '../errors/api-exception';
import { PERMISSIONS_KEY } from './auth.decorators';

/** Enforces `@RequirePermissions(...)` against `ROLE_PERMISSIONS` using the user's CURRENT role. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user = context.switchToHttp().getRequest<Request>().user;
    if (!user) throw ApiException.unauthorized();
    const missing = required.filter((permission) => !hasPermission(user.role, permission));
    if (missing.length > 0) {
      throw ApiException.forbidden('Insufficient permissions', ErrorCode.INSUFFICIENT_PERMISSIONS, {
        required,
      });
    }
    return true;
  }
}
