import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { REQUIRE_FEATURE_KEY } from '../auth/auth.decorators';
import { ApiException } from '../errors/api-exception';
import { AppSettingsService } from './app-settings.service';

/** Enforces `@RequireFeature('<setting key>')`: `404 FEATURE_DISABLED` while the flag is off. */
@Injectable()
export class FeatureFlagGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly settings: AppSettingsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const key = this.reflector.getAllAndOverride<string | undefined>(REQUIRE_FEATURE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!key) return true;
    if (!(await this.settings.getBoolean(key))) throw ApiException.featureDisabled(key);
    return true;
  }
}
