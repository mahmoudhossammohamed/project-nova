import { Controller, Get } from '@nestjs/common';
import { Permission } from '@nova/shared-contracts';
import {
  AllowRestricted,
  CurrentUser,
  OptionalAuth,
  RequirePermissions,
  type AuthUser,
} from '../../src/common/auth';
import { RequireFeature } from '../../src/common/auth/auth.decorators';

/** Test-only routes that exercise the global guards and decorators every feature module relies on. */
@Controller('probe')
export class ProbeController {
  @Get('authenticated')
  authenticated(@CurrentUser() user: AuthUser): { id: string } {
    return { id: user.id };
  }

  @OptionalAuth()
  @Get('optional')
  optional(@CurrentUser() user: AuthUser | undefined): { id: string | null } {
    return { id: user?.id ?? null };
  }

  @AllowRestricted()
  @Get('restricted-ok')
  restrictedOk(@CurrentUser() user: AuthUser): { status: string } {
    return { status: user.status };
  }

  @RequirePermissions(Permission.USERS_BAN)
  @Get('ban-permission')
  banPermission(): { ok: true } {
    return { ok: true };
  }

  @RequirePermissions(Permission.USERS_READ, Permission.USERS_ROLE)
  @Get('role-permission')
  rolePermission(): { ok: true } {
    return { ok: true };
  }

  @RequireFeature('stories.enabled')
  @Get('stories-feature')
  storiesFeature(): { ok: true } {
    return { ok: true };
  }
}
