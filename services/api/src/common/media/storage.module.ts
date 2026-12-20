import { Global, Module } from '@nestjs/common';
import { createStorageProvider, storageConfigFromEnv, type StorageProvider } from '@nova/storage';
import { AppConfigService, ENV_SOURCE } from '../../config';
import { MediaUrlService } from './media-url.service';
import { STORAGE_PROVIDER } from './storage.constants';

/**
 * Global module exposing the `StorageProvider` (`@Inject(STORAGE_PROVIDER)`, from `@nova/storage`) built
 * from the environment (`STORAGE_PROVIDER=local|s3`, …) and the `MediaUrlService`.
 * Tests replace it with `overrideProvider(STORAGE_PROVIDER)`.
 */
@Global()
@Module({
  providers: [
    {
      provide: STORAGE_PROVIDER,
      inject: [ENV_SOURCE, AppConfigService],
      useFactory: (
        env: Record<string, string | undefined>,
        config: AppConfigService,
      ): StorageProvider =>
        createStorageProvider(
          storageConfigFromEnv({
            ...env,
            NODE_ENV: config.env,
            API_PUBLIC_URL: config.apiPublicUrl,
            MEDIA_SIGNING_SECRET: config.mediaSigningSecret,
          }),
        ),
    },
    MediaUrlService,
  ],
  exports: [STORAGE_PROVIDER, MediaUrlService],
})
export class StorageModule {}
