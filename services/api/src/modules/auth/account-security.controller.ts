import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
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
import { CurrentUser, Public, RequireVerifiedEmail, type AuthUser } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { RequestLocale, type Locale } from '../../common/http/locale';
import { ApiErrorResponse } from '../../common/swagger';
import { ThrottlePreset } from '../../common/throttling';
import { AuthResponseDto } from './dto/auth.dto';
import {
  MfaConfirmDto,
  MfaReauthDto,
  MfaRecoveryCodesDto,
  MfaSetupDto,
  MfaStatusDto,
  OAuthLoginDto,
  OAuthProvidersDto,
  PhoneCodeSentDto,
  PhoneRemoveDto,
  PhoneRequestDto,
  PhoneVerifyDto,
} from './dto/security.dto';
import { MfaService } from './mfa/mfa.service';
import { isOAuthProvider, OAuthService } from './oauth/oauth.service';
import { PhoneService } from './phone/phone.service';

const NO_STORE = 'no-store';

/** Second factor, phone verification and social sign-in (all under `/auth`). */
@ApiTags('Auth')
@Controller('auth')
@ThrottlePreset('auth')
export class AccountSecurityController {
  constructor(
    private readonly mfa: MfaService,
    private readonly phone: PhoneService,
    private readonly oauth: OAuthService,
  ) {}

  // ----------------------------------------------------------------------------- MFA

  @Get('mfa')
  @ApiOperation({ summary: 'Two-factor authentication status of the user' })
  @ApiOkResponse({ type: MfaStatusDto })
  mfaStatus(@CurrentUser() user: AuthUser): Promise<MfaStatusDto> {
    return this.mfa.status(user.id);
  }

  @ThrottlePreset('sensitive')
  @Post('mfa/setup')
  @RequireVerifiedEmail()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', NO_STORE)
  @ApiOperation({
    summary: 'Start TOTP enrolment',
    description:
      'Creates a pending authenticator secret (replacing an unconfirmed one). Nothing is enforced until ' +
      '`POST /auth/mfa/enable` confirms a code.',
  })
  @ApiOkResponse({ type: MfaSetupDto })
  @ApiErrorResponse(409, '`MFA_ALREADY_ENABLED`')
  mfaSetup(@CurrentUser() user: AuthUser): Promise<MfaSetupDto> {
    return this.mfa.beginEnrollment(user);
  }

  @Post('mfa/enable')
  @RequireVerifiedEmail()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', NO_STORE)
  @ApiOperation({
    summary: 'Confirm enrolment and turn MFA on',
    description:
      'Returns the recovery codes ONCE. Other sessions of the account are revoked and a security notice is e-mailed.',
  })
  @ApiOkResponse({ type: MfaRecoveryCodesDto })
  @ApiErrorResponse(401, '`MFA_INVALID`')
  mfaEnable(
    @CurrentUser() user: AuthUser,
    @Body() dto: MfaConfirmDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<MfaRecoveryCodesDto> {
    return this.mfa.confirmEnrollment(user, dto.code, meta);
  }

  @ThrottlePreset('sensitive')
  @Post('mfa/disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Turn MFA off',
    description: 'Needs the current password (when the account has one) and a valid second factor.',
  })
  @ApiNoContentResponse({ description: 'MFA disabled' })
  @ApiErrorResponse(401, '`MFA_REQUIRED` or `MFA_INVALID`')
  @ApiErrorResponse(403, '`INVALID_CREDENTIALS` – wrong password')
  async mfaDisable(
    @CurrentUser() user: AuthUser,
    @Body() dto: MfaReauthDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.mfa.disable(user, dto, meta);
  }

  @ThrottlePreset('sensitive')
  @Post('mfa/recovery-codes')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', NO_STORE)
  @ApiOperation({
    summary: 'Replace the recovery codes',
    description: 'Invalidates all earlier codes. Needs the password and a second factor.',
  })
  @ApiOkResponse({ type: MfaRecoveryCodesDto })
  regenerateRecoveryCodes(
    @CurrentUser() user: AuthUser,
    @Body() dto: MfaReauthDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<MfaRecoveryCodesDto> {
    return this.mfa.regenerateRecoveryCodes(user, dto, meta);
  }

  // --------------------------------------------------------------------------- phone

  @ThrottlePreset('sensitive')
  @Post('phone/request')
  @RequireVerifiedEmail()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send a verification code to a phone number',
    description:
      'Accepted whether or not the number belongs to another account. Resend cooldown and an hourly cap ' +
      'apply (`429`). `404 FEATURE_DISABLED` when no SMS provider is configured.',
  })
  @ApiAcceptedResponse({ type: PhoneCodeSentDto })
  @ApiErrorResponse(409, '`PHONE_ALREADY_VERIFIED` – this number is already yours')
  requestPhoneCode(
    @CurrentUser() user: AuthUser,
    @Body() dto: PhoneRequestDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<PhoneCodeSentDto> {
    return this.phone.requestCode(user, dto.phone, meta);
  }

  @Post('phone/verify')
  @RequireVerifiedEmail()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Confirm the phone number with the code from the SMS' })
  @ApiNoContentResponse({ description: 'Phone number verified' })
  @ApiErrorResponse(400, '`OTP_INVALID` or `OTP_EXPIRED`')
  async verifyPhone(
    @CurrentUser() user: AuthUser,
    @Body() dto: PhoneVerifyDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.phone.verifyCode(user, dto.code, meta);
  }

  @ThrottlePreset('sensitive')
  @Delete('phone')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the verified phone number' })
  @ApiNoContentResponse({ description: 'Phone number removed' })
  async removePhone(
    @CurrentUser() user: AuthUser,
    @Body() dto: PhoneRemoveDto,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.phone.remove(user, dto.password, meta);
  }

  // -------------------------------------------------------------------------- social

  @Public()
  @Get('oauth/providers')
  @ApiOperation({ summary: 'Social sign-in providers enabled on this server' })
  @ApiOkResponse({ type: OAuthProvidersDto })
  oauthProviders(): OAuthProvidersDto {
    return { providers: this.oauth.providers() };
  }

  @Public()
  @Post('oauth/:provider')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in (or sign up) with a social/OpenID Connect ID token',
    description:
      '`provider` is `google`, `apple` or `oidc`. The ID token is verified (signature, issuer, audience, expiry, ' +
      'nonce). Existing accounts with the same verified e-mail are linked; accounts with MFA need `mfaCode`.',
  })
  @ApiCreatedResponse({ type: AuthResponseDto })
  @ApiErrorResponse(401, '`OAUTH_TOKEN_INVALID`, `MFA_REQUIRED` or `MFA_INVALID`')
  @ApiErrorResponse(404, '`FEATURE_DISABLED` – the provider is not configured')
  oauthLogin(
    @Param('provider') provider: string,
    @Body() dto: OAuthLoginDto,
    @ClientMeta() meta: RequestMetadata,
    @RequestLocale() locale: Locale,
  ): Promise<AuthResponseDto> {
    if (!isOAuthProvider(provider)) throw ApiException.notFound('Unknown provider');
    return this.oauth.login(provider, dto, meta, locale);
  }
}
