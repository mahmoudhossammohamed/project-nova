/** Notification groups used by preferences (see docs/api/API_CONTRACT.md §3.8). */
export const NOTIFICATION_GROUPS = [
  'likes',
  'comments',
  'followers',
  'mentions',
  'messages',
  'projects',
  'system',
] as const;
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number];

export const NOTIFICATION_TYPE_GROUP: Record<string, NotificationGroup> = {
  VIDEO_LIKE: 'likes',
  COMMENT_LIKE: 'likes',
  COMMENT: 'comments',
  COMMENT_REPLY: 'comments',
  NEW_FOLLOWER: 'followers',
  FOLLOW_REQUEST: 'followers',
  FOLLOW_REQUEST_ACCEPTED: 'followers',
  MENTION: 'mentions',
  MESSAGE: 'messages',
  PROJECT_LIKE: 'projects',
  MODERATION: 'system',
  VERIFICATION: 'system',
  SYSTEM: 'system',
  VIDEO_PUBLISHED: 'followers',
};

export interface NotificationChannelPrefs {
  inApp: boolean;
  push: boolean;
}
export type NotificationPreferences = Record<NotificationGroup, NotificationChannelPrefs>;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  likes: { inApp: true, push: true },
  comments: { inApp: true, push: true },
  followers: { inApp: true, push: true },
  mentions: { inApp: true, push: true },
  messages: { inApp: true, push: true },
  projects: { inApp: true, push: true },
  system: { inApp: true, push: true },
};

export const PAGINATION = { defaultLimit: 20, maxLimit: 50, adminMaxPageSize: 100 } as const;

/** Runtime feature flags / limits stored in `AppSetting` and exposed by `GET /config`. */
export const APP_SETTING_KEYS = {
  STORIES_ENABLED: 'stories.enabled',
  VERIFICATION_ENABLED: 'verification.enabled',
  REGISTRATION_OPEN: 'registration.open',
  MAX_VIDEO_SECONDS: 'upload.maxVideoSeconds',
  MAX_VIDEO_MB: 'upload.maxVideoMb',
  MIN_APP_VERSION: 'app.minVersion',
} as const;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
export interface AdminPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
