/** BullMQ queue + job names and payloads shared by the API (producer) and workers (consumers). */
export const QUEUES = {
  VIDEO_PROCESSING: 'video-processing',
  STORY_PROCESSING: 'story-processing',
  MAIL: 'mail',
  PUSH: 'push',
  MAINTENANCE: 'maintenance',
  ANALYTICS_EVENTS: 'analytics-events',
} as const;

export const JOBS = {
  PROCESS_VIDEO: 'process-video',
  PROCESS_STORY: 'process-story',
  SEND_MAIL: 'send-mail',
  SEND_PUSH: 'send-push',
  DELETE_EXPIRED_ACCOUNTS: 'delete-expired-accounts',
  EXPIRE_STORIES: 'expire-stories',
  RECOMPUTE_TRENDING: 'recompute-trending',
  PRUNE_SEARCH_EVENTS: 'prune-search-events',
  CLEANUP_ORPHAN_UPLOADS: 'cleanup-orphan-uploads',
  CLOSE_STALE_PROCESSING: 'close-stale-processing',
  INGEST_ANALYTICS_EVENTS: 'ingest-analytics-events',
  PRUNE_ANALYTICS_EVENTS: 'prune-analytics-events',
} as const;

export interface ProcessVideoJobData {
  videoId: string;
  sourceKey: string;
  trimStartMs?: number | null;
  trimEndMs?: number | null;
  coverTimeMs?: number | null;
  /** Storage key of a user supplied cover image (already validated by the API). */
  customCoverKey?: string | null;
  maxDurationSeconds?: number;
}

export interface ProcessStoryJobData {
  storyId: string;
  sourceKey: string;
  mediaType: 'IMAGE' | 'VIDEO';
  maxDurationSeconds?: number;
}

export interface SendMailJobData {
  to: string;
  template:
    | 'verify-email'
    | 'reset-password'
    | 'account-deletion-scheduled'
    | 'account-deletion-cancelled'
    | 'moderation-notice'
    | 'email-change'
    | 'reauth-code'
    | 'security-alert';
  locale?: string;
  variables: Record<string, string>;
}

export interface SendPushJobData {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 5_000 },
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};
