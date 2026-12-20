import { Global, Module } from '@nestjs/common';
import { AppSettingsService } from './app-settings.service';
import { FeatureFlagGuard } from './feature-flag.guard';
import { PublicConfigController } from './public-config.controller';

@Global()
@Module({
  controllers: [PublicConfigController],
  providers: [AppSettingsService, FeatureFlagGuard],
  exports: [AppSettingsService, FeatureFlagGuard],
})
export class SettingsModule {}
