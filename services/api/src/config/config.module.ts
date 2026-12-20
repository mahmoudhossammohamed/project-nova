import { Global, Module } from '@nestjs/common';
import type { AppConfig } from './app-config';
import { AppConfigService } from './app-config.service';
import { parseConfig } from './env.schema';

/** Injection token for the raw environment (`process.env` by default); override it in tests. */
export const ENV_SOURCE = Symbol('ENV_SOURCE');
export const APP_CONFIG = Symbol('APP_CONFIG');

@Global()
@Module({
  providers: [
    { provide: ENV_SOURCE, useFactory: () => process.env },
    {
      provide: APP_CONFIG,
      inject: [ENV_SOURCE],
      useFactory: (env: Record<string, string | undefined>): AppConfig => parseConfig(env),
    },
    {
      provide: AppConfigService,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new AppConfigService(config),
    },
  ],
  exports: [ENV_SOURCE, APP_CONFIG, AppConfigService],
})
export class ConfigModule {}
