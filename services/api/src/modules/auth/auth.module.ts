import { Module } from '@nestjs/common';
import { AccountSecurityController } from './account-security.controller';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginRiskService } from './login-risk.service';
import { LoginThrottleService } from './login-throttle.service';
import { MfaService } from './mfa/mfa.service';
import { OAuthService } from './oauth/oauth.service';
import { OidcTokenVerifier } from './oauth/oidc-token.verifier';
import { OneTimeTokenService } from './one-time-token.service';
import { PasswordService } from './password.service';
import { PhoneService } from './phone/phone.service';
import { SessionService } from './session.service';

@Module({
  controllers: [AuthController, AccountSecurityController],
  providers: [
    AuthService,
    PasswordService,
    SessionService,
    OneTimeTokenService,
    LoginThrottleService,
    LoginRiskService,
    MfaService,
    PhoneService,
    OAuthService,
    OidcTokenVerifier,
  ],
  exports: [
    PasswordService,
    SessionService,
    OneTimeTokenService,
    LoginThrottleService,
    MfaService,
    PhoneService,
  ],
})
export class AuthModule {}
