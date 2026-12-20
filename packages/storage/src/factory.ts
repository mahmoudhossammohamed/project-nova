import { StorageConfigError } from './errors';
import { LocalStorageProvider } from './local-provider';
import { S3StorageProvider } from './s3-provider';
import type { StorageConfig, StorageProvider } from './types';

/** Instantiates the provider described by `config` (see `storageConfigFromEnv`). */
export function createStorageProvider(config: StorageConfig): StorageProvider {
  switch (config.provider) {
    case 'local':
      return new LocalStorageProvider(config);
    case 's3':
      return new S3StorageProvider(config);
    default:
      throw new StorageConfigError([
        `unknown storage provider "${(config as { provider?: string }).provider}"`,
      ]);
  }
}
