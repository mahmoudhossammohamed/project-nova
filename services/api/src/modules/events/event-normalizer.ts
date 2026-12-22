import {
  ANALYTICS_EVENT_CATALOG,
  CLIENT_ANALYTICS_EVENT_TYPES,
  type AnalyticsEventType,
  type AnalyticsPlatform,
  type StoredAnalyticsEvent,
} from '@nova/shared-contracts';
import { z } from 'zod';

type PropertyKind = 'number' | 'string' | 'boolean';

/** Context properties allowed on every client event. */
const COMMON_PROPERTIES: Record<string, PropertyKind> = {
  surface: 'string', // for_you | following | profile | search | deep_link ...
  networkType: 'string', // wifi | cellular | offline | unknown
  position: 'number', // index in the feed
};

/**
 * Per-type allow-list. Anything else is dropped, so clients cannot smuggle free text (PII) into the
 * analytics store. Values are bounded below.
 */
export const CLIENT_EVENT_PROPERTIES: Partial<
  Record<AnalyticsEventType, Record<string, PropertyKind>>
> = {
  video_impression: { snapshotId: 'string' },
  video_view_start: { startupMs: 'number', rendition: 'string', fromCache: 'boolean' },
  video_watch_progress: { watchedMs: 'number', durationMs: 'number' },
  video_completed: { watchedMs: 'number', durationMs: 'number' },
  video_replay: { loop: 'number' },
  video_skipped: { watchedMs: 'number', durationMs: 'number' },
  profile_opened: { profileUserId: 'string' },
  playback_error: { code: 'string', rendition: 'string', startupMs: 'number', fatal: 'boolean' },
};

const MAX_STRING = 64;
const MAX_NUMBER = 1e10;
const PAST_WINDOW_MS = 7 * 86_400_000;
const FUTURE_WINDOW_MS = 5 * 60_000;

const clientEventSchema = z.object({
  eventId: z.uuid(),
  type: z.enum(CLIENT_ANALYTICS_EVENT_TYPES as [AnalyticsEventType, ...AnalyticsEventType[]]),
  schemaVersion: z.number().int().min(1),
  occurredAt: z.iso.datetime({ offset: true }),
  sessionId: z.string().min(1).max(MAX_STRING),
  videoId: z.uuid().nullish(),
  properties: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .optional(),
});

export interface NormalizeContext {
  userId: string | null;
  platform: AnalyticsPlatform;
  appVersion: string | null;
  now: Date;
}

/**
 * Validates and normalises one untrusted client event. Returns `null` when it must be rejected:
 * unknown/server-only type, future schema version, missing required video, malformed ids.
 * The user id always comes from the access token, never from the payload.
 */
export function normalizeClientEvent(
  raw: unknown,
  ctx: NormalizeContext,
): StoredAnalyticsEvent | null {
  const parsed = clientEventSchema.safeParse(raw);
  if (!parsed.success) return null;
  const event = parsed.data;
  const definition = ANALYTICS_EVENT_CATALOG[event.type];
  if (definition.origin !== 'client' || event.schemaVersion > definition.version) return null;
  if (definition.requiresVideo && !event.videoId) return null;

  const nowMs = ctx.now.getTime();
  const occurred = Math.min(
    Math.max(Date.parse(event.occurredAt), nowMs - PAST_WINDOW_MS),
    nowMs + FUTURE_WINDOW_MS,
  );
  return {
    eventId: event.eventId,
    type: event.type,
    schemaVersion: event.schemaVersion,
    userId: ctx.userId,
    sessionId: event.sessionId,
    videoId: event.videoId ?? null,
    platform: ctx.platform,
    appVersion: ctx.appVersion,
    occurredAt: new Date(occurred).toISOString(),
    receivedAt: ctx.now.toISOString(),
    properties: sanitizeProperties(event.type, event.properties ?? {}),
  };
}

export function sanitizeProperties(
  type: AnalyticsEventType,
  input: Record<string, string | number | boolean | null>,
): Record<string, string | number | boolean | null> {
  const allowed = { ...COMMON_PROPERTIES, ...(CLIENT_EVENT_PROPERTIES[type] ?? {}) };
  const out: Record<string, string | number | boolean | null> = {};
  // Walk the allow-list, not the client's keys: only server-defined property names are ever written.
  for (const [key, kind] of Object.entries(allowed)) {
    if (!Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (value === null) {
      out[key] = null;
    } else if (kind === 'number' && typeof value === 'number' && Number.isFinite(value)) {
      out[key] = Math.max(-MAX_NUMBER, Math.min(MAX_NUMBER, value));
    } else if (kind === 'string' && typeof value === 'string') {
      out[key] = value.slice(0, MAX_STRING);
    } else if (kind === 'boolean' && typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}
