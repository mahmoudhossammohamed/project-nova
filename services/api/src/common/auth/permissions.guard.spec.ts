import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Permission } from '@nova/shared-contracts';
import { ApiException } from '../errors/api-exception';
import { RequirePermissions } from './auth.decorators';
import { PermissionsGuard } from './permissions.guard';

class Controller {
  @RequirePermissions(Permission.USERS_BAN)
  banHandler() {}

  @RequirePermissions(Permission.USERS_BAN, Permission.USERS_ROLE)
  banAndRoleHandler() {}

  openHandler() {}
}

function contextFor(handler: () => void, user: { role: string } | undefined, type = 'http') {
  return {
    getType: () => type,
    getHandler: () => handler,
    getClass: () => Controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function rejection(fn: () => unknown): ApiException {
  try {
    fn();
  } catch (error) {
    return error as ApiException;
  }
  throw new Error('expected the guard to reject');
}

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector());
  const proto = Controller.prototype;

  it('lets routes without requirements through (also anonymous)', () => {
    expect(guard.canActivate(contextFor(proto.openHandler, undefined))).toBe(true);
  });

  it('answers 401 when a protected route has no user', () => {
    expect(
      rejection(() => guard.canActivate(contextFor(proto.banHandler, undefined))).getStatus(),
    ).toBe(401);
  });

  it.each(['ADMIN', 'SUPER_ADMIN'])('allows %s to ban', (role) => {
    expect(guard.canActivate(contextFor(proto.banHandler, { role }))).toBe(true);
  });

  it.each(['USER', 'MODERATOR'])('rejects %s with 403 INSUFFICIENT_PERMISSIONS', (role) => {
    const error = rejection(() => guard.canActivate(contextFor(proto.banHandler, { role })));
    expect(error.getStatus()).toBe(403);
    expect(error.code).toBe('INSUFFICIENT_PERMISSIONS');
    expect(error.details).toEqual({ required: [Permission.USERS_BAN] });
  });

  it('requires ALL listed permissions', () => {
    expect(
      rejection(() => guard.canActivate(contextFor(proto.banAndRoleHandler, { role: 'ADMIN' })))
        .code,
    ).toBe('INSUFFICIENT_PERMISSIONS');
    expect(guard.canActivate(contextFor(proto.banAndRoleHandler, { role: 'SUPER_ADMIN' }))).toBe(
      true,
    );
  });

  it('ignores non-http contexts', () => {
    expect(guard.canActivate(contextFor(proto.banHandler, undefined, 'rpc'))).toBe(true);
  });
});
