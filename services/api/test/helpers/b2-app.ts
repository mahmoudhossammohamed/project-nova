import { jest } from '@jest/globals';
import type { NotifyInput } from '../../src/common/notifications-port';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createTestApp, type TestApp } from './test-app';

export interface B2App extends TestApp {
  /** Every notification that went through `NOTIFICATIONS_PORT` (the real service still delivers it). */
  notifications: NotifyInput[];
}

/** Boots the full app with the real notification and video-view ports; records what is notified. */
export async function createB2App(): Promise<B2App> {
  const notifications: NotifyInput[] = [];
  const ctx = await createTestApp();
  const service = ctx.get<NotificationsService>(NotificationsService);
  const original = service.notify.bind(service);
  jest.spyOn(service, 'notify').mockImplementation((input: NotifyInput) => {
    notifications.push(input);
    return original(input);
  });
  return Object.assign(ctx, { notifications });
}
