import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ClientMeta, type RequestMetadata } from '../../common/audit';
import { AllowRestricted, CurrentUser, Public, type AuthUser } from '../../common/auth';
import { MeViewDto, SettingsViewDto } from '../../common/presenters';
import { ApiErrorResponse } from '../../common/swagger';
import { ThrottlePreset } from '../../common/throttling';
import { DataExportService } from './data-export.service';
import { DataExportDto } from './dto/data-export.dto';
import {
  ChangeEmailDto,
  ConfirmEmailChangeDto,
  DeleteAccountDto,
  DeletionScheduledDto,
  DeviceParamDto,
  RegisterDeviceDto,
  RequestEmailCodeDto,
  UpdatePrivacyDto,
  UpdateProfileDto,
  UpdateSettingsDto,
  UpdateUsernameDto,
} from './dto/me.dto';
import { MeService } from './me.service';

@ApiTags('Me')
@Controller('me')
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly dataExport: DataExportService,
  ) {}

  @AllowRestricted()
  @Get()
  @ApiOperation({
    summary: 'The signed-in user',
    description: 'Also available to restricted accounts so clients can show the account status.',
  })
  @ApiOkResponse({ type: MeViewDto })
  getMe(@CurrentUser('id') userId: string): Promise<MeViewDto> {
    return this.me.getMe(userId);
  }

  @Patch('profile')
  @ApiOperation({
    summary: 'Update the profile',
    description:
      'Partial update. `null` or an empty string clears bio, location, website and professionalTitle. ' +
      'Limits: bio 300, skills/interests ≤ 30 (de-duplicated), socialLinks ≤ 10, https URLs only.',
  })
  @ApiOkResponse({ type: MeViewDto })
  updateProfile(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateProfileDto,
  ): Promise<MeViewDto> {
    return this.me.updateProfile(userId, dto);
  }

  @ThrottlePreset('sensitive')
  @Patch('username')
  @ApiOperation({ summary: 'Change the username (rate limited)' })
  @ApiOkResponse({ type: MeViewDto })
  @ApiErrorResponse(409, '`USERNAME_TAKEN`')
  updateUsername(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateUsernameDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<MeViewDto> {
    return this.me.updateUsername(user, dto.username, meta);
  }

  @Patch('privacy')
  @ApiOperation({
    summary: 'Make the account private or public',
    description: 'Switching to public accepts every pending follow request.',
  })
  @ApiOkResponse({ type: MeViewDto })
  updatePrivacy(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdatePrivacyDto,
  ): Promise<MeViewDto> {
    return this.me.updatePrivacy(userId, dto.isPrivate);
  }

  @Get('settings')
  @ApiOperation({ summary: 'Get the settings' })
  @ApiOkResponse({ type: SettingsViewDto })
  getSettings(@CurrentUser('id') userId: string): Promise<SettingsViewDto> {
    return this.me.getSettings(userId);
  }

  @Patch('settings')
  @ApiOperation({
    summary: 'Update the settings (partial)',
    description:
      '`notificationPrefs` is merged per group (`likes`, `comments`, `followers`, `mentions`, `messages`, ' +
      '`projects`, `system`) and channel (`inApp`, `push`).',
  })
  @ApiOkResponse({ type: SettingsViewDto })
  updateSettings(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateSettingsDto,
  ): Promise<SettingsViewDto> {
    return this.me.updateSettings(userId, dto);
  }

  @AllowRestricted()
  @ThrottlePreset('sensitive')
  @Post('reauth/email-code')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send a one-time code to the current email for accounts without password or MFA',
  })
  @ApiAcceptedResponse({ description: 'Code sent to the current address' })
  @ApiErrorResponse(429, 'Please wait before requesting another code')
  async requestEmailCode(
    @CurrentUser() user: AuthUser,
    @Body() dto: RequestEmailCodeDto,
  ): Promise<void> {
    await this.me.requestEmailCode(user, dto.action);
  }

  @ThrottlePreset('sensitive')
  @Post('email/change')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Request an email change',
    description:
      'Re-authenticates with password, MFA or current-inbox code, mails a confirmation link to the new address and a notice to ' +
      'the old one. The address changes once the link is confirmed (`POST /me/email/confirm`).',
  })
  @ApiAcceptedResponse({ description: 'Confirmation mail sent' })
  @ApiErrorResponse(403, '`INVALID_CREDENTIALS` or `OTP_INVALID`')
  @ApiErrorResponse(409, '`EMAIL_TAKEN`')
  async requestEmailChange(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangeEmailDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.me.requestEmailChange(user, dto, meta);
  }

  @Public()
  @ThrottlePreset('auth')
  @Post('email/confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Confirm an email change with the emailed token' })
  @ApiNoContentResponse({ description: 'The email address was changed and verified' })
  @ApiErrorResponse(400, '`TOKEN_INVALID` or `TOKEN_EXPIRED`')
  @ApiErrorResponse(409, '`EMAIL_TAKEN` – someone registered the address in the meantime')
  async confirmEmailChange(
    @Body() dto: ConfirmEmailChangeDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.me.confirmEmailChange(dto.token, meta);
  }

  @Post('devices')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Register a push (FCM) device token',
    description: 'Idempotent. A token moves to the calling account if another account had it.',
  })
  @ApiNoContentResponse({ description: 'Registered' })
  async registerDevice(
    @CurrentUser('id') userId: string,
    @Body() dto: RegisterDeviceDto,
  ): Promise<void> {
    await this.me.registerDevice(userId, dto);
  }

  @Delete('devices/:token')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Unregister a push device token (idempotent)' })
  @ApiNoContentResponse({ description: 'Unregistered' })
  async unregisterDevice(
    @CurrentUser('id') userId: string,
    @Param() params: DeviceParamDto,
  ): Promise<void> {
    await this.me.unregisterDevice(userId, params.token);
  }

  @ThrottlePreset('sensitive')
  @Get('data-export')
  @ApiOperation({
    summary: 'Export my data',
    description:
      'Bounded JSON document with the account, profile, settings, video metadata, comments, likes, ' +
      'follows and blocks of the caller. Messages are included as a count only.',
  })
  @ApiOkResponse({ type: DataExportDto })
  exportData(@CurrentUser('id') userId: string): Promise<DataExportDto> {
    return this.dataExport.export(userId);
  }

  @AllowRestricted()
  @ThrottlePreset('sensitive')
  @Post('delete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Delete my account (after a grace period)',
    description:
      'Re-authenticates with password, MFA or current-inbox code, hides the profile, revokes every session and schedules the ' +
      'irreversible deletion after `ACCOUNT_DELETION_GRACE_DAYS`. Signing in again cancels it.',
  })
  @ApiAcceptedResponse({ type: DeletionScheduledDto })
  @ApiErrorResponse(403, '`INVALID_CREDENTIALS` or `OTP_INVALID`')
  @ApiErrorResponse(409, 'The last super administrator cannot delete the account')
  async deleteAccount(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeleteAccountDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<DeletionScheduledDto> {
    const scheduledAt = await this.me.requestDeletion(user, dto, meta);
    return { deletionScheduledAt: scheduledAt.toISOString() };
  }

  @AllowRestricted()
  @Post('delete/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cancel a scheduled account deletion (idempotent)' })
  @ApiNoContentResponse({ description: 'Deletion cancelled (or none was scheduled)' })
  async cancelDeletion(
    @CurrentUser() user: AuthUser,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.me.cancelDeletion(user, meta);
  }
}
