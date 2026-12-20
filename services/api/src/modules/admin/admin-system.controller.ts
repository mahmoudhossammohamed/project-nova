import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser, RequirePermissions } from '../../common/auth';
import { ClientMeta, type RequestMetadata } from '../../common/audit';
import { AdminSystemService } from './admin-system.service';
import { AuditLogQueryDto, UpdateSettingDto } from './dto/admin-system.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminSystemController {
  constructor(private readonly system: AdminSystemService) {}

  @Get('audit-logs')
  @RequirePermissions('audit:read')
  @ApiOperation({ summary: 'Audit trail (moderators see only their own entries)' })
  audit(@CurrentUser() actor: AuthUser, @Query() query: AuditLogQueryDto) {
    return this.system.auditLogs(actor, query);
  }

  @Get('settings')
  @RequirePermissions('settings:read')
  @ApiOperation({ summary: 'Runtime settings' })
  settings() {
    return this.system.listSettings();
  }

  @Put('settings/:key')
  @RequirePermissions('settings:write')
  @ApiOperation({ summary: 'Update a runtime setting (validated per key; SUPER_ADMIN)' })
  update(
    @CurrentUser() actor: AuthUser,
    @Param('key') key: string,
    @Body() dto: UpdateSettingDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.system.updateSetting(actor, key, dto.value, meta);
  }
}
