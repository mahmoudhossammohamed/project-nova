import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ClientMeta, type RequestMetadata } from '../../common/audit';
import { AllowRestricted, CurrentUser, Public, type AuthUser } from '../../common/auth';
import { RequestLocale, type Locale } from '../../common/http/locale';
import { ApiErrorResponse } from '../../common/swagger';
import { ThrottlePreset } from '../../common/throttling';
import { AuthService } from './auth.service';
import {
  AuthResponseDto,
  AuthTokensDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  LogoutDto,
  RefreshTokenDto,
  RegisterDto,
  ResetPasswordDto,
  SessionDto,
  UsernameAvailabilityDto,
  UsernameAvailabilityQueryDto,
  VerifyEmailDto,
} from './dto/auth.dto';

@ApiTags('Auth')
@Controller('auth')
@ThrottlePreset('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @ApiOperation({
    summary: 'Create an account',
    description:
      'Creates the user, profile and default settings, signs the user in and e-mails a verification link.',
  })
  @ApiCreatedResponse({ type: AuthResponseDto })
  @ApiErrorResponse(400, '`VALIDATION_FAILED` or `WEAK_PASSWORD`')
  @ApiErrorResponse(403, 'Registration is closed (`registration.open` = false)')
  @ApiErrorResponse(409, '`EMAIL_TAKEN` or `USERNAME_TAKEN`')
  register(
    @Body() dto: RegisterDto,
    @ClientMeta() meta: RequestMetadata,
    @RequestLocale() locale: Locale,
  ): Promise<AuthResponseDto> {
    return this.auth.register(dto, meta, locale);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in with email or username',
    description:
      'Send the email or username as `identifier` (`email` / `username` are accepted aliases). ' +
      'A `PENDING_DELETION` account is restored (deletion cancelled). Suspended and banned accounts can ' +
      'sign in but are restricted afterwards. Repeated failures lock the identifier for a while (`429`).',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiErrorResponse(401, '`INVALID_CREDENTIALS` (also for unknown accounts)')
  login(@Body() dto: LoginDto, @ClientMeta() meta: RequestMetadata): Promise<AuthResponseDto> {
    return this.auth.login(dto, meta);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate the refresh token',
    description:
      'Every successful call returns a NEW refresh token and invalidates the presented one. Presenting an ' +
      'already-rotated token revokes the whole session (`REFRESH_TOKEN_REUSED`).',
  })
  @ApiOkResponse({ type: AuthTokensDto })
  @ApiErrorResponse(401, '`TOKEN_INVALID`, `TOKEN_EXPIRED` or `REFRESH_TOKEN_REUSED`')
  refresh(
    @Body() dto: RefreshTokenDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<AuthTokensDto> {
    return this.auth.refresh(dto.refreshToken, meta);
  }

  @AllowRestricted()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'End a session',
    description: 'Revokes the session of `refreshToken` (or the current session when omitted).',
  })
  @ApiNoContentResponse({ description: 'Session ended' })
  async logout(
    @CurrentUser() user: AuthUser,
    @Body() dto: LogoutDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.auth.logout(user, dto.refreshToken, meta);
  }

  @AllowRestricted()
  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End every session of the user (all devices)' })
  @ApiNoContentResponse({ description: 'All sessions revoked' })
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.auth.logoutAll(user, meta);
  }

  @Public()
  @ThrottlePreset('sensitive')
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Request a password-reset email',
    description: 'Always answers `202`, whether or not the address belongs to an account.',
  })
  @ApiAcceptedResponse({ description: 'Accepted (an email is sent when the account exists)' })
  forgotPassword(@Body() dto: ForgotPasswordDto): void {
    this.auth.forgotPassword(dto.email);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Set a new password with a reset token',
    description: 'Single-use token (1 hour). Revokes every session of the account.',
  })
  @ApiNoContentResponse({ description: 'Password changed' })
  @ApiErrorResponse(400, '`TOKEN_INVALID`, `TOKEN_EXPIRED` or `WEAK_PASSWORD`')
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.auth.resetPassword(dto.token, dto.newPassword, meta);
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Confirm the email address with the emailed token' })
  @ApiNoContentResponse({ description: 'Email verified' })
  @ApiErrorResponse(400, '`TOKEN_INVALID` or `TOKEN_EXPIRED`')
  async verifyEmail(
    @Body() dto: VerifyEmailDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.auth.verifyEmail(dto.token, meta);
  }

  @ThrottlePreset('sensitive')
  @AllowRestricted()
  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send a new verification email',
    description: 'Invalidates earlier links. A no-op for already verified accounts.',
  })
  @ApiAcceptedResponse({ description: 'Accepted' })
  async resendVerification(@CurrentUser() user: AuthUser): Promise<void> {
    await this.auth.resendVerification(user);
  }

  @ThrottlePreset('sensitive')
  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Change the password',
    description: 'Revokes every other session; the current session stays signed in.',
  })
  @ApiNoContentResponse({ description: 'Password changed' })
  @ApiErrorResponse(400, '`WEAK_PASSWORD`')
  @ApiErrorResponse(403, '`INVALID_CREDENTIALS` – the current password is wrong')
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.auth.changePassword(user, dto, meta);
  }

  @AllowRestricted()
  @Get('sessions')
  @ApiOperation({ summary: 'List the active sessions (devices) of the user' })
  @ApiOkResponse({ type: SessionDto, isArray: true })
  listSessions(@CurrentUser() user: AuthUser): Promise<SessionDto[]> {
    return this.auth.listSessions(user);
  }

  @AllowRestricted()
  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke one session' })
  @ApiNoContentResponse({ description: 'Session revoked' })
  @ApiErrorResponse(404, 'Session not found')
  async revokeSession(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.auth.revokeSession(user, id, meta);
  }

  @Public()
  @Get('username-available')
  @ApiOperation({ summary: 'Check whether a username can be registered' })
  @ApiOkResponse({ type: UsernameAvailabilityDto })
  usernameAvailable(
    @Query() query: UsernameAvailabilityQueryDto,
  ): Promise<UsernameAvailabilityDto> {
    return this.auth.usernameAvailability(query.username);
  }
}
