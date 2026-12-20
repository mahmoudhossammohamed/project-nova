import type { NotificationType } from '../../generated/prisma/client';

/** What a feature module reports when something notification-worthy happened. */
export interface NotifyInput {
  type: NotificationType;
  /** User who receives the notification. */
  recipientId: string;
  /** User who caused it (omit for system notifications). Self-notifications are dropped. */
  actorId?: string | null;
  /** `video` | `comment` | `project` | `user` | `conversation` | … */
  entityType?: string | null;
  entityId?: string | null;
  /** Small denormalised render payload (no secrets, no message bodies beyond a short preview). */
  data?: Record<string, unknown>;
}

/**
 * Injection token of the notification sink. Feature modules (social, comments, projects, moderation, …)
 * inject it with `@Inject(NOTIFICATIONS_PORT)`; the global `NotificationsModule` provides the implementation.
 * `notify` never throws: failures are logged so the triggering request is not affected.
 */
export const NOTIFICATIONS_PORT = Symbol('NOTIFICATIONS_PORT');

export interface NotificationsPort {
  notify(input: NotifyInput): Promise<void>;
}
