import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../config';
import { NOTIFICATIONS_PORT } from '../../common/notifications-port';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import {
  createFirebaseClientFactory,
  FcmPushProvider,
} from './push/fcm-push.provider';
import { NoopPushProvider } from './push/noop-push.provider';
import { PUSH_PROVIDER, type PushProvider } from './push/push.provider';
import { PushProcessor } from './push/push.processor';
import { PushService } from './push/push.service';

/**
 * Notification centre + push delivery. Global so every feature module can inject
 * `NOTIFICATIONS_PORT` without importing this module.
 */
@Global()
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    { provide: NOTIFICATIONS_PORT, useExisting: NotificationsService },
    {
      provide: PUSH_PROVIDER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): PushProvider => {
        const { serviceAccountJson, serviceAccountPath } = config.fcm;
        if (!serviceAccountJson && !serviceAccountPath) return new NoopPushProvider();
        return new FcmPushProvider(
          createFirebaseClientFactory({ json: serviceAccountJson, path: serviceAccountPath }),
        );
      },
    },
    PushService,
    PushProcessor,
  ],
  exports: [NOTIFICATIONS_PORT, NotificationsService, PushService],
})
export class NotificationsModule {}
