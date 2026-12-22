import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  ANALYTICS_EVENT_CATALOG,
  ErrorCode,
  JOBS,
  QUEUES,
  type AnalyticsEventType,
  type AnalyticsPlatform,
  type IngestAnalyticsEventsJobData,
  type StoredAnalyticsEvent,
} from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { QueuesService } from '../../common/queues';
import { TelemetryService } from '../../common/telemetry';
import { PrismaService, type PrismaExecutor } from '../../database';
import type { Prisma } from '../../generated/prisma/client';
import { normalizeClientEvent } from './event-normalizer';

export const ANALYTICS_EVENT_RETENTION_DAYS = 90;

/** Properties holding another account's id (the purge strips the same ones). */
const USER_ID_PROPERTIES = ['targetUserId', 'profileUserId'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ServerEventInput {
  type: AnalyticsEventType;
  userId: string | null;
  videoId?: string | null;
  properties?: Record<string, string | number | boolean | null>;
}

/**
 * Behavioural event pipeline: validate → enqueue (`analytics-events`) → batch insert by
 * `EventsProcessor`. `analytics_events` is an append-only analytics log, never a source of truth.
 *
 * Failure policy: analytics must never break user-facing features. Server-side emits are
 * fire-and-forget; client batches fall back to a direct insert when the queue is down and only
 * answer `503` (retry later, events are idempotent by `eventId`) when both paths fail.
 */
@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);
  private readonly ingested;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueuesService,
    telemetry: TelemetryService,
  ) {
    this.ingested = telemetry.counter(
      'nova_analytics_events_total',
      'Analytics events by origin and outcome',
      ['origin', 'outcome'],
    );
  }

  async ingestClientBatch(
    userId: string | null,
    platform: AnalyticsPlatform,
    appVersion: string | null,
    rawEvents: unknown[],
  ): Promise<{ accepted: number; rejected: number }> {
    const now = new Date();
    const seen = new Set<string>();
    const events: StoredAnalyticsEvent[] = [];
    for (const raw of rawEvents) {
      const event = normalizeClientEvent(raw, { userId, platform, appVersion, now });
      if (event && !seen.has(event.eventId)) {
        seen.add(event.eventId);
        events.push(event);
      }
    }
    const rejected = rawEvents.length - events.length;
    if (rejected > 0) this.ingested.inc({ origin: 'client', outcome: 'rejected' }, rejected);
    if (events.length > 0) {
      await this.dispatch(events, true);
      this.ingested.inc({ origin: 'client', outcome: 'accepted' }, events.length);
    }
    return { accepted: events.length, rejected };
  }

  /** Records an event the API itself observed (after its write committed). Never throws. */
  emitServer(input: ServerEventInput): void {
    const now = new Date().toISOString();
    const event: StoredAnalyticsEvent = {
      eventId: randomUUID(),
      type: input.type,
      schemaVersion: ANALYTICS_EVENT_CATALOG[input.type].version,
      userId: input.userId,
      sessionId: null,
      videoId: input.videoId ?? null,
      platform: 'server',
      appVersion: null,
      occurredAt: now,
      receivedAt: now,
      properties: sanitizeServerProperties(input.properties),
    };
    this.dispatch([event], false).then(
      () => this.ingested.inc({ origin: 'server', outcome: 'accepted' }),
      (err: unknown) => {
        this.ingested.inc({ origin: 'server', outcome: 'dropped' });
        this.logger.warn(`Dropped server event ${input.type}: ${(err as Error).message}`);
      },
    );
  }

  /**
   * Idempotent batch insert (primary key = `eventId`). Used by the queue consumer and fallbacks.
   *
   * An event can wait in the queue while its account is purged, so account ids are checked as it is stored
   * and unlinked the same way the purge unlinks stored events. `FOR KEY SHARE` makes a concurrent purge
   * (which locks the row `FOR UPDATE`) wait for this insert and then anonymise it with the rest.
   */
  async persist(events: StoredAnalyticsEvent[]): Promise<number> {
    if (events.length === 0) return 0;
    const userIds = referencedUserIds(events);
    if (userIds.length === 0) return this.insert(this.prisma, events);
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM users WHERE id = ANY(${userIds}::uuid[]) AND status <> 'DELETED' FOR KEY SHARE`;
      return this.insert(tx, unlinkMissingUsers(events, new Set(rows.map((row) => row.id))));
    });
  }

  private async insert(db: PrismaExecutor, events: StoredAnalyticsEvent[]): Promise<number> {
    const { count } = await db.analyticsEvent.createMany({
      data: events.map((event) => ({
        id: event.eventId,
        type: event.type,
        schemaVersion: event.schemaVersion,
        userId: event.userId,
        sessionId: event.sessionId,
        videoId: event.videoId,
        platform: event.platform,
        appVersion: event.appVersion,
        occurredAt: new Date(event.occurredAt),
        receivedAt: new Date(event.receivedAt),
        properties: event.properties as Prisma.InputJsonValue,
      })),
      skipDuplicates: true,
    });
    return count;
  }

  private async dispatch(events: StoredAnalyticsEvent[], surfaceFailure: boolean): Promise<void> {
    try {
      await this.queues.add<IngestAnalyticsEventsJobData>(
        QUEUES.ANALYTICS_EVENTS,
        JOBS.INGEST_ANALYTICS_EVENTS,
        { events },
        { removeOnComplete: true, removeOnFail: 1000 },
      );
      return;
    } catch (err) {
      this.logger.warn(
        `Analytics queue unavailable, inserting directly: ${(err as Error).message}`,
      );
    }
    try {
      await this.persist(events);
    } catch (err) {
      if (!surfaceFailure) throw err;
      this.logger.error(`Analytics ingestion unavailable: ${(err as Error).message}`);
      throw new ApiException(
        503,
        ErrorCode.SERVICE_UNAVAILABLE,
        'Event ingestion is temporarily unavailable',
        undefined,
        { 'Retry-After': '30' },
      );
    }
  }
}

/** Every account id the events mention, lower-cased like PostgreSQL returns them. */
function referencedUserIds(events: StoredAnalyticsEvent[]): string[] {
  const ids = events.flatMap((event) => [
    event.userId,
    ...USER_ID_PROPERTIES.map((key) => event.properties[key]),
  ]);
  return [
    ...new Set(
      ids
        .filter((id): id is string => typeof id === 'string' && UUID.test(id))
        .map((id) => id.toLowerCase()),
    ),
  ];
}

/** Drops ids of accounts outside `live`; the actor's session id goes with their user id. */
function unlinkMissingUsers(
  events: StoredAnalyticsEvent[],
  live: Set<string>,
): StoredAnalyticsEvent[] {
  const missing = (id: unknown) =>
    typeof id === 'string' && UUID.test(id) && !live.has(id.toLowerCase());
  return events.map((event) => {
    const properties = { ...event.properties };
    for (const key of USER_ID_PROPERTIES) if (missing(properties[key])) delete properties[key];
    const actor = missing(event.userId) ? { userId: null, sessionId: null } : {};
    return { ...event, ...actor, properties };
  });
}

function sanitizeServerProperties(
  input: ServerEventInput['properties'],
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    out[key] = typeof value === 'string' ? value.slice(0, 64) : value;
  }
  return out;
}
