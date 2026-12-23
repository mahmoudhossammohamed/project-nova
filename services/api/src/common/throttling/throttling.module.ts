import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppConfigService } from '../../config';
import { RedisService } from '../redis/redis.service';
import { getThrottlePreset } from './app-throttler.guard';
import { RedisThrottlerStorage } from './redis-throttler.storage';

/**
 * Named throttlers backed by Redis: `default` (global), `auth`, `sensitive`, `report` and `events` (selected
 * per route with `@ThrottlePreset(...)`; a preset replaces the default for that route).
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService, RedisService],
      useFactory: (config: AppConfigService, redis: RedisService) => {
        const t = config.throttle;
        return {
          storage: new RedisThrottlerStorage(redis),
          throttlers: [
            {
              name: 'default',
              ttl: t.default.ttlSeconds * 1000,
              limit: t.default.limit,
              skipIf: (ctx) => getThrottlePreset(ctx) !== undefined,
            },
            {
              name: 'auth',
              ttl: t.auth.ttlSeconds * 1000,
              limit: t.auth.limit,
              skipIf: (ctx) => getThrottlePreset(ctx) !== 'auth',
            },
            {
              name: 'sensitive',
              ttl: t.sensitive.ttlSeconds * 1000,
              limit: t.sensitive.limit,
              skipIf: (ctx) => getThrottlePreset(ctx) !== 'sensitive',
            },
            {
              name: 'report',
              ttl: t.report.ttlSeconds * 1000,
              limit: t.report.limit,
              skipIf: (ctx) => getThrottlePreset(ctx) !== 'report',
            },
            {
              name: 'events',
              ttl: t.events.ttlSeconds * 1000,
              limit: t.events.limit,
              skipIf: (ctx) => getThrottlePreset(ctx) !== 'events',
            },
          ],
        };
      },
    }),
  ],
  exports: [ThrottlerModule],
})
export class ThrottlingModule {}
