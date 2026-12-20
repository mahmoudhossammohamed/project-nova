import { Injectable } from '@nestjs/common';
import type { AppConfig } from './app-config';

/**
 * Typed, immutable view of the validated configuration:
 * `config.jwt.accessSecret`, `config.isProduction`, `config.throttle.auth`, …
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AppConfigService extends Readonly<AppConfig> {}

@Injectable()
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AppConfigService {
  constructor(config: AppConfig) {
    Object.assign(this, config);
  }
}
