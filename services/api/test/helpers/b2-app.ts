import { NOTIFICATIONS_PORT, type NotifyInput } from '../../src/common/notifications-port';
import { VIDEO_VIEWS_PORT } from '../../src/common/ports';
import { createTestApp, type TestApp } from './test-app';

export interface B2App extends TestApp {
  /** Every notification emitted through `NOTIFICATIONS_PORT`. */
  notifications: NotifyInput[];
}

/** Boots the app with recording stand-ins for the ports that other teams implement. */
export async function createB2App(): Promise<B2App> {
  const notifications: NotifyInput[] = [];
  const notificationsPort = {
    notify: (input: NotifyInput) => {
      notifications.push(input);
      return Promise.resolve();
    },
  };
  const videoViewsPort = {
    viewsByIds: (ids: string[]) => Promise.resolve(ids.map((id) => ({ id }))),
  };
  const ctx = await createTestApp({
    providers: [
      { provide: NOTIFICATIONS_PORT, useValue: notificationsPort },
      { provide: VIDEO_VIEWS_PORT, useValue: videoViewsPort },
    ],
    // Overrides win when the real modules are bound in the application.
    customize: (builder) =>
      builder
        .overrideProvider(NOTIFICATIONS_PORT)
        .useValue(notificationsPort)
        .overrideProvider(VIDEO_VIEWS_PORT)
        .useValue(videoViewsPort),
  });
  return Object.assign(ctx, { notifications });
}
