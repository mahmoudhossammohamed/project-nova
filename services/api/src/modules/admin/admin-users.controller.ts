import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser, RequirePermissions } from '../../common/auth';
import { ClientMeta, type RequestMetadata } from '../../common/audit';
import { AdminUsersService } from './admin-users.service';
import {
  AdminUserListQueryDto,
  BanUserDto,
  ChangeRoleDto,
  RestoreUserDto,
  RestrictUserDto,
  SuspendUserDto,
} from './dto/admin-users.dto';
import { AdminPageQueryDto } from '../../common/pagination';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'List users' })
  list(@Query() query: AdminUserListQueryDto) {
    return this.users.list(query);
  }

  @Get(':id')
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'User detail with counts, recent actions, open reports, verification' })
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.detail(id);
  }

  @Get(':id/activity')
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'Activity timeline (newest first)' })
  activity(@Param('id', ParseUUIDPipe) id: string, @Query() query: AdminPageQueryDto) {
    return this.users.activity(id, query);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @RequirePermissions('users:suspend')
  @ApiOperation({ summary: 'Suspend (moderators: `until` required)' })
  suspend(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SuspendUserDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.users.suspend(actor, id, dto, meta);
  }

  @Post(':id/ban')
  @HttpCode(200)
  @RequirePermissions('users:ban')
  @ApiOperation({ summary: 'Ban a user (ADMIN+)' })
  ban(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BanUserDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.users.ban(actor, id, dto, meta);
  }

  @Post(':id/restrict')
  @HttpCode(200)
  @RequirePermissions('users:suspend')
  @ApiOperation({
    summary: 'Restrict to read-only access (sessions stay valid; lift with `restore`)',
  })
  restrict(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RestrictUserDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.users.restrict(actor, id, dto, meta);
  }

  @Post(':id/revoke-sessions')
  @HttpCode(200)
  @RequirePermissions('users:suspend')
  @ApiOperation({
    summary: 'Sign the user out of every device (incident response)',
    description:
      'Revokes all refresh-token sessions and disconnects live sockets; the account state is unchanged.',
  })
  revokeSessions(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.users.revokeSessions(actor, id, meta);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermissions('users:suspend')
  @ApiOperation({ summary: 'Lift a suspension (un-banning needs users:ban)' })
  restore(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RestoreUserDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.users.restore(actor, id, dto, meta);
  }

  @Patch(':id/role')
  @RequirePermissions('users:role')
  @ApiOperation({ summary: 'Change role (SUPER_ADMIN; the last SUPER_ADMIN is protected)' })
  role(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeRoleDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.users.changeRole(actor, id, dto, meta);
  }

  @Post(':id/verify')
  @HttpCode(200)
  @RequirePermissions('verification:review')
  @ApiOperation({ summary: 'Grant the verified badge' })
  verify(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.users.verify(actor, id, meta);
  }

  @Post(':id/revoke-verification')
  @HttpCode(200)
  @RequirePermissions('verification:review')
  @ApiOperation({ summary: 'Revoke the verified badge' })
  revoke(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.users.revokeVerification(actor, id, meta);
  }
}
