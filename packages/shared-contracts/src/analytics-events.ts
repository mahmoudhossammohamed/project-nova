/**
 * Versioned behavioural event catalog (docs/architecture/EVENTS.md).
 *
 * - `client` events are reported by apps through `POST /events` (batched). They describe things only
 *   the client can observe (impressions, watch progress, skips, playback errors) and are treated as
 *   untrusted analytics input: they never change counters, permissions or moderation state.
 * - `server` events are emitted by the API itself after the authoritative write committed (a like
 *   row exists, a follow row exists, ...). Clients cannot submit them, so engagement numbers cannot be
 *   forged through the event endpoint.
 *
 * Adding a property is backwards compatible (bump nothing). Renaming/removing/retyping one requires a
 * new `schemaVersion` and both versions must be accepted until old app versions are gone.
 */
export const ANALYTICS_EVENT_TYPES = {
  VIDEO_IMPRESSION: 'video_impression',
  VIDEO_VIEW_START: 'video_view_start',
  VIDEO_WATCH_PROGRESS: 'video_watch_progress',
  VIDEO_COMPLETED: 'video_completed',
  VIDEO_REPLAY: 'video_replay',
  VIDEO_SKIPPED: 'video_skipped',
  LIKE_CREATED: 'like_created',
  LIKE_REMOVED: 'like_removed',
  COMMENT_CREATED: 'comment_created',
  SHARE_CREATED: 'share_created',
  FOLLOW_CREATED: 'follow_created',
  FOLLOW_REMOVED: 'follow_removed',
  BOOKMARK_CREATED: 'bookmark_created',
  PROFILE_OPENED: 'profile_opened',
  SEARCH_PERFORMED: 'search_performed',
  NOT_INTERESTED: 'not_interested',
  REPORT_CREATED: 'report_created',
  UPLOAD_COMPLETED: 'upload_completed',
  PLAYBACK_ERROR: 'playback_error',
} as const;

export type AnalyticsEventType = (typeof ANALYTICS_EVENT_TYPES)[keyof typeof ANALYTICS_EVENT_TYPES];

export type AnalyticsEventOrigin = 'client' | 'server';

export interface AnalyticsEventDefinition {
  origin: AnalyticsEventOrigin;
  /** Current schema version. */
  version: number;
  /** Whether `videoId` is required. */
  requiresVideo: boolean;
}

export const ANALYTICS_EVENT_CATALOG: Record<AnalyticsEventType, AnalyticsEventDefinition> = {
  video_impression: { origin: 'client', version: 1, requiresVideo: true },
  video_view_start: { origin: 'client', version: 1, requiresVideo: true },
  video_watch_progress: { origin: 'client', version: 1, requiresVideo: true },
  video_completed: { origin: 'client', version: 1, requiresVideo: true },
  video_replay: { origin: 'client', version: 1, requiresVideo: true },
  video_skipped: { origin: 'client', version: 1, requiresVideo: true },
  profile_opened: { origin: 'client', version: 1, requiresVideo: false },
  playback_error: { origin: 'client', version: 1, requiresVideo: true },
  like_created: { origin: 'server', version: 1, requiresVideo: true },
  like_removed: { origin: 'server', version: 1, requiresVideo: true },
  comment_created: { origin: 'server', version: 1, requiresVideo: true },
  share_created: { origin: 'server', version: 1, requiresVideo: true },
  follow_created: { origin: 'server', version: 1, requiresVideo: false },
  follow_removed: { origin: 'server', version: 1, requiresVideo: false },
  bookmark_created: { origin: 'server', version: 1, requiresVideo: true },
  search_performed: { origin: 'server', version: 1, requiresVideo: false },
  not_interested: { origin: 'server', version: 1, requiresVideo: true },
  report_created: { origin: 'server', version: 1, requiresVideo: false },
  upload_completed: { origin: 'server', version: 1, requiresVideo: true },
};

export const CLIENT_ANALYTICS_EVENT_TYPES = (
  Object.keys(ANALYTICS_EVENT_CATALOG) as AnalyticsEventType[]
).filter((type) => ANALYTICS_EVENT_CATALOG[type].origin === 'client');

/** Maximum events per `POST /events` request. */
export const ANALYTICS_MAX_BATCH = 50;

export type AnalyticsPlatform = 'ios' | 'android' | 'web' | 'server';

/** One event as submitted by a client. `userId` is never accepted from clients (taken from the token). */
export interface ClientAnalyticsEvent {
  /** UUID generated on the device when the event happened; idempotency key for retries. */
  eventId: string;
  type: AnalyticsEventType;
  schemaVersion: number;
  /** Device clock (ISO 8601). Clamped server-side to [now - 7 days, now + 5 min]. */
  occurredAt: string;
  sessionId: string;
  videoId?: string | null;
  /** Type-specific, non-sensitive properties (validated against an allow-list). */
  properties?: Record<string, string | number | boolean | null>;
}

export interface AnalyticsEventBatch {
  platform: AnalyticsPlatform;
  appVersion?: string | null;
  events: ClientAnalyticsEvent[];
}

/** Normalised event as stored in `analytics_events` and carried on the `analytics-events` queue. */
export interface StoredAnalyticsEvent {
  eventId: string;
  type: AnalyticsEventType;
  schemaVersion: number;
  userId: string | null;
  sessionId: string | null;
  videoId: string | null;
  platform: AnalyticsPlatform;
  appVersion: string | null;
  occurredAt: string;
  receivedAt: string;
  properties: Record<string, string | number | boolean | null>;
}

export interface IngestAnalyticsEventsJobData {
  events: StoredAnalyticsEvent[];
}
