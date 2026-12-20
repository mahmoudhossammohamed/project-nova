import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginThrottleService } from './login-throttle.service';
import { OneTimeTokenService } from './one-time-token.service';
import { PasswordService } from './password.service';
import { SessionService } from './session.service';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    SessionService,
    OneTimeTokenService,
    LoginThrottleService,
  ],
  exports: [PasswordService, SessionService, OneTimeTokenService, LoginThrottleService],
})
export class AuthModule {}
