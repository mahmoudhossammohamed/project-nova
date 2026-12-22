import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { APP_SETTING_KEYS } from '@nova/shared-contracts';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser, RequireFeature, RequirePermissions } from '../../common/auth';
import { ClientMeta, type RequestMetadata } from '../../common/audit';
import {
  AppealVerificationDto,
  ApproveVerificationDto,
  RejectVerificationDto,
  SubmitVerificationDto,
  VerificationListQueryDto,
} from './dto/verification.dto';
import { VerificationService } from './verification.service';

@ApiTags('verification')
@ApiBearerAuth()
@Controller()
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Get('me/verification')
  @RequireFeature(APP_SETTING_KEYS.VERIFICATION_ENABLED)
  @ApiOperation({ summary: 'My verification status and latest request' })
  mine(@CurrentUser('id') userId: string) {
    return this.verification.getMine(userId);
  }

  @Post('me/verification')
  @HttpCode(201)
  @RequireFeature(APP_SETTING_KEYS.VERIFICATION_ENABLED)
  @ApiOperation({ summary: 'Request verification (one pending request at a time)' })
  submit(@CurrentUser('id') userId: string, @Body() dto: SubmitVerificationDto) {
    return this.verification.submit(userId, dto);
  }

  @Post('me/verification/:id/appeal')
  @HttpCode(201)
  @RequireFeature(APP_SETTING_KEYS.VERIFICATION_ENABLED)
  @ApiOperation({
    summary: 'Appeal a rejected request (once, within the appeal window)',
    description: 'Creates a new pending request that a different reviewer has to decide.',
  })
  appeal(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AppealVerificationDto,
  ) {
    return this.verification.appeal(userId, id, dto.statement);
  }

  @Get('admin/verification-requests')
  @RequirePermissions('verification:review')
  @ApiOperation({ summary: 'Verification queue' })
  list(@Query() query: VerificationListQueryDto) {
    return this.verification.list(query);
  }

  @Post('admin/verification-requests/:id/approve')
  @HttpCode(200)
  @RequirePermissions('verification:review')
  @ApiOperation({ summary: 'Approve: grants the verified badge' })
  approve(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveVerificationDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.verification.approve(actor, id, dto, meta);
  }

  @Post('admin/verification-requests/:id/reject')
  @HttpCode(200)
  @RequirePermissions('verification:review')
  @ApiOperation({ summary: 'Reject with a note' })
  reject(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectVerificationDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.verification.reject(actor, id, dto, meta);
  }
}
