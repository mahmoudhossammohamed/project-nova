import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AccessTokenService } from './access-token.service';
import { AccountStateService } from './account-state.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';

/** Global authentication/authorisation building blocks (guards are registered as APP_GUARDs in AppModule). */
@Global()
@Module({
  imports: [JwtModule.register({})],
  providers: [AccessTokenService, AccountStateService, JwtAuthGuard, PermissionsGuard],
  exports: [AccessTokenService, AccountStateService, JwtAuthGuard, PermissionsGuard],
})
export class AuthCoreModule {}
