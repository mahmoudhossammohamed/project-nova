import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { ApiException } from '../../common/errors';
import { MediaUrlService } from '../../common/media/media-url.service';
import { UserMiniPresenter } from '../../common/presenters';
import { CacheService } from '../../common/redis/cache.service';
import type { DateRangeQueryDto, GrowthQueryDto } from './dto/analytics.dto';

const CACHE_TTL_SECONDS = 60;
const MAX_RANGE_DAYS = 366;
const DAY_MS = 86_400_000;

const num = (value: unknown): number => Number(value ?? 0);

/** Admin dashboard aggregates; heavy ones are cached for a minute (Redis) – keys include the parameters. */
@Injectable()
export class AdminAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly media: MediaUrlService,
    private readonly users: UserMiniPresenter,
  ) {}

  private cached<T>(key: string, compute: () => Promise<T>): Promise<T> {
    return this.cache.remember<T>(`admin:analytics:${key}`, CACHE_TTL_SECONDS, compute);
  }

  /** Inclusive UTC day range; defaults to the last 30 days. Rejects inverted or oversized ranges. */
  private range(query: DateRangeQueryDto): { from: string; to: string } {
    const today = new Date().toISOString().slice(0, 10);
    const to = query.to ?? today;
    const from = query.from ?? new Date(Date.parse(to) - 29 * DAY_MS).toISOString().slice(0, 10);
    const f = Date.parse(from);
    const t = Date.parse(to);
    if (
      Number.isNaN(f) ||
      Number.isNaN(t) ||
      new Date(f).toISOString().slice(0, 10) !== from ||
      new Date(t).toISOString().slice(0, 10) !== to
    ) {
      throw ApiException.validation([
        { field: 'from', message: 'Dates must be valid YYYY-MM-DD days' },
      ]);
    }
    if (f > t)
      throw ApiException.validation([{ field: 'from', message: '`from` must not be after `to`' }]);
    if ((t - f) / DAY_MS + 1 > MAX_RANGE_DAYS) {
      throw ApiException.validation([
        { field: 'to', message: `The range is limited to ${MAX_RANGE_DAYS} days` },
      ]);
    }
    return { from, to };
  }

  // ───────────────────────────── storage (shared with overview) ─────────────────────────────

  async storage() {
    return this.cached('storage', async () => {
      const [assets, processed] = await Promise.all([
        this.prisma.$queryRaw<Array<{ purpose: string; bytes: bigint; files: bigint }>>`
          SELECT purpose::text AS purpose, COALESCE(sum("sizeBytes"), 0)::bigint AS bytes, count(*)::bigint AS files
            FROM media_assets WHERE status = 'UPLOADED' GROUP BY purpose ORDER BY purpose`,
        this.prisma.$queryRaw<Array<{ bytes: bigint; files: bigint }>>`
          SELECT COALESCE(sum("sizeBytes"), 0)::bigint AS bytes, count(*)::bigint AS files
            FROM videos WHERE "deletedAt" IS NULL AND "processingStatus" = 'READY'`,
      ]);
      const byPurpose = assets.map((r) => ({
        purpose: r.purpose,
        bytes: num(r.bytes),
        files: num(r.files),
      }));
      const processedVideoBytes = num(processed[0]?.bytes);
      return {
        totalBytes: byPurpose.reduce((a, r) => a + r.bytes, 0) + processedVideoBytes,
        byPurpose,
        processedVideoBytes,
        processedVideos: num(processed[0]?.files),
      };
    });
  }

  // ───────────────────────────── overview ─────────────────────────────

  async overview() {
    return this.cached('overview', async () => {
      const [row] = await this.prisma.$queryRaw<Array<Record<string, bigint | number>>>`
        SELECT
          (SELECT count(*) FROM users WHERE status <> 'DELETED') AS "totalUsers",
          (SELECT count(DISTINCT "userId") FROM user_daily_activity WHERE day >= (now() AT TIME ZONE 'UTC')::date) AS "a1",
          (SELECT count(DISTINCT "userId") FROM user_daily_activity WHERE day > (now() AT TIME ZONE 'UTC')::date - 7) AS "a7",
          (SELECT count(DISTINCT "userId") FROM user_daily_activity WHERE day > (now() AT TIME ZONE 'UTC')::date - 30) AS "a30",
          (SELECT count(*) FROM users WHERE ("createdAt" AT TIME ZONE 'UTC')::date >= (now() AT TIME ZONE 'UTC')::date) AS "n1",
          (SELECT count(*) FROM users WHERE ("createdAt" AT TIME ZONE 'UTC')::date > (now() AT TIME ZONE 'UTC')::date - 7) AS "n7",
          (SELECT count(*) FROM users WHERE ("createdAt" AT TIME ZONE 'UTC')::date > (now() AT TIME ZONE 'UTC')::date - 30) AS "n30",
          (SELECT count(*) FROM videos WHERE "deletedAt" IS NULL) AS "totalVideos",
          (SELECT count(*) FROM videos WHERE "deletedAt" IS NULL AND "processingStatus" = 'READY') AS "readyVideos",
          (SELECT COALESCE(sum("viewsCount"), 0) FROM videos WHERE "deletedAt" IS NULL) AS "totalViews",
          (SELECT COALESCE(sum("likesCount"), 0) FROM videos WHERE "deletedAt" IS NULL) AS "totalLikes",
          (SELECT count(*) FROM comments WHERE "deletedAt" IS NULL AND "moderationStatus" <> 'REMOVED') AS "totalComments",
          (SELECT count(*) FROM reports r JOIN moderation_cases c ON c.id = r."caseId" WHERE c.status <> 'RESOLVED') AS "openReports",
          (SELECT count(*) FROM moderation_cases WHERE status <> 'RESOLVED') AS "openCases",
          ((SELECT count(*) FROM videos WHERE "deletedAt" IS NULL AND "moderationStatus" = 'PENDING_REVIEW')
           + (SELECT count(*) FROM comments WHERE "deletedAt" IS NULL AND "moderationStatus" = 'PENDING_REVIEW')
           + (SELECT count(*) FROM projects WHERE "moderationStatus" = 'PENDING_REVIEW')
           + (SELECT count(*) FROM stories WHERE "moderationStatus" = 'PENDING_REVIEW')) AS "pendingReview",
          (SELECT count(*) FROM videos WHERE "deletedAt" IS NULL AND "processingStatus" = 'FAILED') AS "processingFailures"`;
      const storage = await this.storage();
      return {
        totalUsers: num(row.totalUsers),
        activeUsers: { d1: num(row.a1), d7: num(row.a7), d30: num(row.a30) },
        newUsers: { today: num(row.n1), d7: num(row.n7), d30: num(row.n30) },
        totalVideos: num(row.totalVideos),
        readyVideos: num(row.readyVideos),
        totalViews: num(row.totalViews),
        totalLikes: num(row.totalLikes),
        totalComments: num(row.totalComments),
        openReports: num(row.openReports),
        openCases: num(row.openCases),
        pendingReview: num(row.pendingReview),
        processingFailures: num(row.processingFailures),
        storageBytes: storage.totalBytes,
      };
    });
  }

  // ───────────────────────────── growth ─────────────────────────────

  async growth(query: GrowthQueryDto) {
    const { from, to } = this.range(query);
    const interval = query.interval ?? 'day';
    return this.cached(`growth:${from}:${to}:${interval}`, async () => {
      const step =
        interval === 'week' ? Prisma.sql`'1 week'::interval` : Prisma.sql`'1 day'::interval`;
      const bucket = (col: Prisma.Sql) =>
        interval === 'week'
          ? Prisma.sql`date_trunc('week', ${col} AT TIME ZONE 'UTC')::date`
          : Prisma.sql`(${col} AT TIME ZONE 'UTC')::date`;
      const dayBucket =
        interval === 'week'
          ? Prisma.sql`date_trunc('week', day::timestamp)::date`
          : Prisma.sql`day`;
      const first =
        interval === 'week'
          ? Prisma.sql`date_trunc('week', ${from}::date)::date`
          : Prisma.sql`${from}::date`;
      const rows = await this.prisma.$queryRaw<
        Array<{
          date: Date;
          newUsers: number;
          newVideos: number;
          activeUsers: number;
          views: number;
        }>
      >`
        WITH buckets AS (SELECT g::date AS d FROM generate_series(${first}, ${to}::date, ${step}) g),
        lo AS (SELECT (SELECT min(d) FROM buckets)::timestamp AT TIME ZONE 'UTC' AS ts),
        hi AS (SELECT (${to}::date + 1)::timestamp AT TIME ZONE 'UTC' AS ts),
        u AS (SELECT ${bucket(Prisma.sql`"createdAt"`)} AS d, count(*)::int AS n FROM users
               WHERE "createdAt" >= (SELECT ts FROM lo) AND "createdAt" < (SELECT ts FROM hi) GROUP BY 1),
        v AS (SELECT ${bucket(Prisma.sql`"createdAt"`)} AS d, count(*)::int AS n FROM videos
               WHERE "createdAt" >= (SELECT ts FROM lo) AND "createdAt" < (SELECT ts FROM hi) AND "deletedAt" IS NULL GROUP BY 1),
        a AS (SELECT ${dayBucket} AS d, count(DISTINCT "userId")::int AS n FROM user_daily_activity
               WHERE day >= (SELECT min(d) FROM buckets) AND day <= ${to}::date GROUP BY 1),
        w AS (SELECT ${bucket(Prisma.sql`"createdAt"`)} AS d, count(*)::int AS n FROM video_views
               WHERE "createdAt" >= (SELECT ts FROM lo) AND "createdAt" < (SELECT ts FROM hi) GROUP BY 1)
        SELECT b.d AS date, COALESCE(u.n, 0)::int AS "newUsers", COALESCE(v.n, 0)::int AS "newVideos",
               COALESCE(a.n, 0)::int AS "activeUsers", COALESCE(w.n, 0)::int AS views
          FROM buckets b LEFT JOIN u ON u.d = b.d LEFT JOIN v ON v.d = b.d
          LEFT JOIN a ON a.d = b.d LEFT JOIN w ON w.d = b.d ORDER BY b.d`;
      return rows.map((r) => ({ ...r, date: r.date.toISOString().slice(0, 10) }));
    });
  }

  // ───────────────────────────── content ─────────────────────────────

  async content(query: DateRangeQueryDto) {
    const { from, to } = this.range(query);
    return this.cached(`content:${from}:${to}`, async () => {
      const lo = Prisma.sql`${from}::date::timestamp AT TIME ZONE 'UTC'`;
      const hi = Prisma.sql`(${to}::date + 1)::timestamp AT TIME ZONE 'UTC'`;
      const [series, top, cats] = await Promise.all([
        this.prisma.$queryRaw<
          Array<{ date: Date; views: number; likes: number; comments: number; shares: number }>
        >`
          WITH days AS (SELECT g::date AS d FROM generate_series(${from}::date, ${to}::date, interval '1 day') g),
          w AS (SELECT ("createdAt" AT TIME ZONE 'UTC')::date AS d, count(*)::int AS n FROM video_views WHERE "createdAt" >= ${lo} AND "createdAt" < ${hi} GROUP BY 1),
          l AS (SELECT ("createdAt" AT TIME ZONE 'UTC')::date AS d, count(*)::int AS n FROM video_likes WHERE "createdAt" >= ${lo} AND "createdAt" < ${hi} GROUP BY 1),
          c AS (SELECT ("createdAt" AT TIME ZONE 'UTC')::date AS d, count(*)::int AS n FROM comments WHERE "createdAt" >= ${lo} AND "createdAt" < ${hi} AND "deletedAt" IS NULL GROUP BY 1),
          s AS (SELECT ("createdAt" AT TIME ZONE 'UTC')::date AS d, count(*)::int AS n FROM video_shares WHERE "createdAt" >= ${lo} AND "createdAt" < ${hi} GROUP BY 1)
          SELECT days.d AS date, COALESCE(w.n,0)::int AS views, COALESCE(l.n,0)::int AS likes,
                 COALESCE(c.n,0)::int AS comments, COALESCE(s.n,0)::int AS shares
            FROM days LEFT JOIN w USING (d) LEFT JOIN l USING (d) LEFT JOIN c USING (d) LEFT JOIN s USING (d) ORDER BY days.d`,
        this.prisma.$queryRaw<
          Array<{
            id: string;
            caption: string;
            authorId: string;
            thumbnailKey: string | null;
            views: number;
            likes: number;
            comments: number;
            shares: number;
          }>
        >`
          WITH top AS (
            SELECT "videoId", count(*)::int AS views FROM video_views
             WHERE "createdAt" >= ${lo} AND "createdAt" < ${hi} GROUP BY 1 ORDER BY 2 DESC, 1 DESC LIMIT 10)
          SELECT v.id::text AS id, v.caption, v."authorId"::text AS "authorId", COALESCE(v."coverKey", v."thumbnailKey") AS "thumbnailKey",
                 top.views,
                 (SELECT count(*) FROM video_likes x WHERE x."videoId" = v.id AND x."createdAt" >= ${lo} AND x."createdAt" < ${hi})::int AS likes,
                 (SELECT count(*) FROM comments x WHERE x."videoId" = v.id AND x."deletedAt" IS NULL AND x."createdAt" >= ${lo} AND x."createdAt" < ${hi})::int AS comments,
                 (SELECT count(*) FROM video_shares x WHERE x."videoId" = v.id AND x."createdAt" >= ${lo} AND x."createdAt" < ${hi})::int AS shares
            FROM top JOIN videos v ON v.id = top."videoId" WHERE v."deletedAt" IS NULL
           ORDER BY top.views DESC, v.id DESC`,
        this.prisma.$queryRaw<
          Array<{
            id: string | null;
            slug: string | null;
            name: string;
            videos: number;
            views: number;
            likes: number;
          }>
        >`
          SELECT c.id::text AS id, c.slug, COALESCE(c.name, 'Uncategorized') AS name,
                 count(DISTINCT v.id)::int AS videos,
                 (SELECT count(*) FROM video_views x JOIN videos vv ON vv.id = x."videoId"
                   WHERE vv."categoryId" IS NOT DISTINCT FROM v."categoryId" AND vv."deletedAt" IS NULL AND x."createdAt" >= ${lo} AND x."createdAt" < ${hi})::int AS views,
                 (SELECT count(*) FROM video_likes x JOIN videos vv ON vv.id = x."videoId"
                   WHERE vv."categoryId" IS NOT DISTINCT FROM v."categoryId" AND vv."deletedAt" IS NULL AND x."createdAt" >= ${lo} AND x."createdAt" < ${hi})::int AS likes
            FROM videos v LEFT JOIN categories c ON c.id = v."categoryId"
           WHERE v."deletedAt" IS NULL AND v."publishedAt" IS NOT NULL
           GROUP BY c.id, c.slug, c.name, v."categoryId"
           ORDER BY views DESC, videos DESC, name LIMIT 10`,
      ]);
      const [minis, thumbs] = await Promise.all([
        this.users.byIds(top.map((t) => t.authorId)),
        this.media.urls(top.map((t) => t.thumbnailKey)),
      ]);
      return {
        series: series.map((r) => ({ ...r, date: r.date.toISOString().slice(0, 10) })),
        topVideos: top.map((t) => ({
          id: t.id,
          caption: t.caption,
          author: minis.get(t.authorId) ?? null,
          thumbnailUrl: t.thumbnailKey ? (thumbs.get(t.thumbnailKey) ?? null) : null,
          views: t.views,
          likes: t.likes,
          comments: t.comments,
          shares: t.shares,
        })),
        topCategories: cats,
      };
    });
  }

  // ───────────────────────────── retention ─────────────────────────────

  /**
   * Cohorts = signup day (UTC), last 30 days. `dN` = share of the cohort with an activity row exactly N days
   * after signup; `null` while that day is still in the future (cohort too young).
   */
  async retention() {
    return this.cached('retention', async () => {
      const rows = await this.prisma.$queryRaw<
        Array<{
          cohort: Date;
          size: number;
          r1: number | null;
          r7: number | null;
          r30: number | null;
        }>
      >`
        WITH today AS (SELECT (now() AT TIME ZONE 'UTC')::date AS d),
        cohort AS (
          SELECT id, (("createdAt" AT TIME ZONE 'UTC')::date) AS cday FROM users
           WHERE ("createdAt" AT TIME ZONE 'UTC')::date > (SELECT d FROM today) - 30 AND status <> 'DELETED'),
        ret AS (
          SELECT c.cday, a.day - c.cday AS n, count(DISTINCT c.id) AS users
            FROM cohort c JOIN user_daily_activity a ON a."userId" = c.id AND a.day IN (c.cday + 1, c.cday + 7, c.cday + 30)
           GROUP BY 1, 2)
        SELECT c.cday AS cohort, count(*)::int AS size,
          CASE WHEN c.cday + 1 > (SELECT d FROM today) THEN NULL ELSE COALESCE((SELECT users FROM ret r WHERE r.cday = c.cday AND r.n = 1), 0)::float8 / count(*) END AS r1,
          CASE WHEN c.cday + 7 > (SELECT d FROM today) THEN NULL ELSE COALESCE((SELECT users FROM ret r WHERE r.cday = c.cday AND r.n = 7), 0)::float8 / count(*) END AS r7,
          CASE WHEN c.cday + 30 > (SELECT d FROM today) THEN NULL ELSE COALESCE((SELECT users FROM ret r WHERE r.cday = c.cday AND r.n = 30), 0)::float8 / count(*) END AS r30
          FROM cohort c GROUP BY c.cday ORDER BY c.cday`;
      return {
        cohorts: rows.map((r) => ({
          cohortDate: r.cohort.toISOString().slice(0, 10),
          size: r.size,
          d1: r.r1 === null ? null : Number(r.r1.toFixed(4)),
          d7: r.r7 === null ? null : Number(r.r7.toFixed(4)),
          d30: r.r30 === null ? null : Number(r.r30.toFixed(4)),
        })),
      };
    });
  }

  // ───────────────────────────── moderation ─────────────────────────────

  async moderation() {
    return this.cached('moderation', async () => {
      const [head, byStatus, byPriority, byReason, byResolution] = await Promise.all([
        this.prisma.$queryRaw<
          Array<{ openReports: bigint; pendingAppeals: bigint; avgHours: number | null }>
        >`
          SELECT (SELECT count(*) FROM reports r JOIN moderation_cases c ON c.id = r."caseId" WHERE c.status <> 'RESOLVED') AS "openReports",
                 (SELECT count(*) FROM appeals WHERE status = 'PENDING') AS "pendingAppeals",
                 (SELECT avg(extract(epoch FROM ("resolvedAt" - "createdAt")) / 3600)::float8
                    FROM moderation_cases WHERE status = 'RESOLVED' AND "resolvedAt" IS NOT NULL) AS "avgHours"`,
        this.prisma.$queryRaw<Array<{ status: string; count: bigint }>>`
          SELECT status::text AS status, count(*)::bigint AS count FROM moderation_cases GROUP BY 1 ORDER BY 1`,
        this.prisma.$queryRaw<Array<{ priority: number; count: bigint }>>`
          SELECT priority, count(*)::bigint AS count FROM moderation_cases WHERE status <> 'RESOLVED' GROUP BY 1 ORDER BY 1 DESC`,
        this.prisma.$queryRaw<Array<{ reason: string; count: bigint }>>`
          SELECT reason::text AS reason, count(*)::bigint AS count FROM reports GROUP BY 1 ORDER BY 2 DESC, 1`,
        this.prisma.$queryRaw<Array<{ resolution: string; count: bigint }>>`
          SELECT resolution::text AS resolution, count(*)::bigint AS count FROM moderation_cases
           WHERE resolution IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1`,
      ]);
      const h = head[0];
      return {
        openReports: num(h?.openReports),
        pendingAppeals: num(h?.pendingAppeals),
        averageResolutionHours:
          h?.avgHours === null || h?.avgHours === undefined ? null : Number(h.avgHours.toFixed(2)),
        casesByStatus: byStatus.map((r) => ({ status: r.status, count: num(r.count) })),
        openCasesByPriority: byPriority.map((r) => ({ priority: r.priority, count: num(r.count) })),
        reportsByReason: byReason.map((r) => ({ reason: r.reason, count: num(r.count) })),
        resolutions: byResolution.map((r) => ({ resolution: r.resolution, count: num(r.count) })),
      };
    });
  }

  // ───────────────────────────── processing ─────────────────────────────

  /**
   * `averageDurationSeconds` is the wall time from creation to the READY transition of videos finished in the
   * last 30 days (upload + processing; the video row stores no separate processing start), ignoring rows
   * touched for more than 6 hours (later edits/counters bump `updatedAt`).
   */
  async processing() {
    return this.cached('processing', async () => {
      const [byStatus, avg, failures24, recent, stages] = await Promise.all([
        this.prisma.$queryRaw<Array<{ status: string; count: bigint }>>`
          SELECT "processingStatus"::text AS status, count(*)::bigint AS count FROM videos
           WHERE "deletedAt" IS NULL GROUP BY 1 ORDER BY 1`,
        this.prisma.$queryRaw<Array<{ avg: number | null }>>`
          SELECT avg(extract(epoch FROM ("updatedAt" - "createdAt")))::float8 AS avg FROM videos
           WHERE "processingStatus" = 'READY' AND "deletedAt" IS NULL AND "updatedAt" >= now() - interval '30 days'
             AND "updatedAt" - "createdAt" < interval '6 hours'`,
        this.prisma.$queryRaw<Array<{ n: bigint }>>`
          SELECT count(*)::bigint AS n FROM videos
           WHERE "processingStatus" = 'FAILED' AND "deletedAt" IS NULL AND "updatedAt" >= now() - interval '24 hours'`,
        this.prisma.video.findMany({
          where: { processingStatus: 'FAILED', deletedAt: null },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: 10,
          select: {
            id: true,
            caption: true,
            authorId: true,
            processingError: true,
            updatedAt: true,
          },
        }),
        // Stage durations of jobs finished in the last 30 days; NULL timestamps (pre-migration rows) are skipped.
        this.prisma.$queryRaw<
          Array<{
            finished: bigint;
            rejected: bigint;
            failed: bigint;
            queue_p50: number | null;
            queue_p95: number | null;
            proc_p50: number | null;
            proc_p95: number | null;
          }>
        >`
          SELECT count(*)::bigint AS finished,
                 count(*) FILTER (WHERE "processingStatus" = 'REJECTED')::bigint AS rejected,
                 count(*) FILTER (WHERE "processingStatus" = 'FAILED')::bigint AS failed,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ("processingStartedAt" - "processingQueuedAt")))
                   FILTER (WHERE "processingStartedAt" IS NOT NULL AND "processingQueuedAt" IS NOT NULL) AS queue_p50,
                 percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM ("processingStartedAt" - "processingQueuedAt")))
                   FILTER (WHERE "processingStartedAt" IS NOT NULL AND "processingQueuedAt" IS NOT NULL) AS queue_p95,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ("processingCompletedAt" - "processingStartedAt")))
                   FILTER (WHERE "processingStatus" = 'READY' AND "processingStartedAt" IS NOT NULL) AS proc_p50,
                 percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM ("processingCompletedAt" - "processingStartedAt")))
                   FILTER (WHERE "processingStatus" = 'READY' AND "processingStartedAt" IS NOT NULL) AS proc_p95
            FROM videos
           WHERE "processingCompletedAt" >= now() - interval '30 days'`,
      ]);
      const minis = await this.users.byIds(recent.map((v) => v.authorId));
      const s = stages[0];
      const finished = num(s?.finished);
      const seconds = (v: number | null | undefined) =>
        v === null || v === undefined ? null : Number(Number(v).toFixed(1));
      return {
        byStatus: byStatus.map((r) => ({ status: r.status, count: num(r.count) })),
        averageDurationSeconds:
          avg[0]?.avg === null || avg[0] === undefined ? null : Number(avg[0].avg.toFixed(1)),
        failuresLast24h: num(failures24[0]?.n),
        last30Days: {
          finished,
          failureRate: finished ? Number((num(s?.failed) / finished).toFixed(4)) : null,
          rejectionRate: finished ? Number((num(s?.rejected) / finished).toFixed(4)) : null,
          queueWaitSeconds: { p50: seconds(s?.queue_p50), p95: seconds(s?.queue_p95) },
          processingSeconds: { p50: seconds(s?.proc_p50), p95: seconds(s?.proc_p95) },
        },
        recentFailures: recent.map((v) => ({
          videoId: v.id,
          caption: v.caption,
          author: minis.get(v.authorId) ?? null,
          error: v.processingError,
          failedAt: v.updatedAt.toISOString(),
        })),
      };
    });
  }

  // ───────────────────────────── playback quality (analytics_events) ─────────────────────────────

  /**
   * Client playback quality over an inclusive UTC day range, computed from the raw `analytics_events`
   * store (90-day retention). Definitions follow docs/architecture/EVENTS.md §5. Rates are `null`
   * when their denominator is zero, never a misleading 0.
   */
  async playback(query: DateRangeQueryDto) {
    const { from, to } = this.range(query);
    return this.cached(`playback:${from}:${to}`, async () => {
      const start = new Date(`${from}T00:00:00.000Z`);
      const end = new Date(Date.parse(`${to}T00:00:00.000Z`) + DAY_MS);
      type Row = {
        impressed_pairs: bigint;
        started_pairs: bigint;
        starts: bigint;
        completions: bigint;
        quick_skips: bigint;
        errors: bigint;
        fatal_errors: bigint;
        startup_p50: number | null;
        startup_p95: number | null;
      };
      // One pass over the (type, occurredAt) index; grouped by day and by platform with GROUPING SETS.
      // `p` holds one row per impressed (day, session, video) pair, flagged when that pair also started.
      const rows = await this.prisma.$queryRaw<
        Array<Row & { day: string | null; platform: string | null }>
      >`
        WITH e AS (
          SELECT type, platform, "sessionId", "videoId", properties,
                 to_char("occurredAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                 CASE WHEN jsonb_typeof(properties->'startupMs') = 'number'
                      THEN (properties->>'startupMs')::float8 END AS startup_ms,
                 CASE WHEN jsonb_typeof(properties->'watchedMs') = 'number'
                      THEN (properties->>'watchedMs')::float8 END AS watched_ms
            FROM analytics_events
           WHERE type IN ('video_impression', 'video_view_start', 'video_completed', 'video_skipped', 'playback_error')
             AND "occurredAt" >= ${start} AND "occurredAt" < ${end}
        ),
        p AS (
          SELECT day, platform, bool_or(type = 'video_view_start') AS started
            FROM e
           WHERE type IN ('video_impression', 'video_view_start')
             AND "sessionId" IS NOT NULL AND "videoId" IS NOT NULL
           GROUP BY day, platform, "sessionId", "videoId"
          HAVING bool_or(type = 'video_impression')
        ),
        u AS (
          SELECT day, platform, type, properties, startup_ms, watched_ms, NULL::boolean AS started FROM e
          UNION ALL
          SELECT day, platform, 'pair', '{}'::jsonb, NULL, NULL, started FROM p
        )
        SELECT day, platform,
               count(*) FILTER (WHERE type = 'pair')::bigint AS impressed_pairs,
               count(*) FILTER (WHERE type = 'pair' AND started)::bigint AS started_pairs,
               count(*) FILTER (WHERE type = 'video_view_start')::bigint AS starts,
               count(*) FILTER (WHERE type = 'video_completed')::bigint AS completions,
               count(*) FILTER (WHERE type = 'video_skipped' AND watched_ms < 3000)::bigint AS quick_skips,
               count(*) FILTER (WHERE type = 'playback_error')::bigint AS errors,
               count(*) FILTER (WHERE type = 'playback_error' AND properties->>'fatal' = 'true')::bigint AS fatal_errors,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY startup_ms)
                 FILTER (WHERE type = 'video_view_start' AND startup_ms IS NOT NULL) AS startup_p50,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY startup_ms)
                 FILTER (WHERE type = 'video_view_start' AND startup_ms IS NOT NULL) AS startup_p95
          FROM u
         GROUP BY GROUPING SETS ((), (day), (platform))
         ORDER BY day NULLS FIRST, platform NULLS FIRST`;

      const ratio = (n: bigint, d: bigint) =>
        num(d) > 0 ? Number((num(n) / num(d)).toFixed(4)) : null;
      const ms = (v: number | null) => (v === null ? null : Math.round(Number(v)));
      const shape = (r: Row) => {
        const starts = num(r.starts);
        const fatal = num(r.fatal_errors);
        return {
          impressions: num(r.impressed_pairs),
          viewStarts: starts,
          startRate: ratio(r.started_pairs, r.impressed_pairs),
          completionRate: ratio(r.completions, r.starts),
          skipRate: ratio(r.quick_skips, r.starts),
          playbackErrors: num(r.errors),
          playbackFailureRate:
            starts + fatal > 0 ? Number((fatal / (starts + fatal)).toFixed(4)) : null,
          startupMs: { p50: ms(r.startup_p50), p95: ms(r.startup_p95) },
        };
      };
      const empty: Row = {
        impressed_pairs: 0n,
        started_pairs: 0n,
        starts: 0n,
        completions: 0n,
        quick_skips: 0n,
        errors: 0n,
        fatal_errors: 0n,
        startup_p50: null,
        startup_p95: null,
      };
      const total = rows.find((r) => r.day === null && r.platform === null) ?? empty;
      const byDay = new Map(
        rows.filter((r) => r.day !== null).map((r) => [r.day as string, r] as const),
      );
      const days: string[] = [];
      for (let t = start.getTime(); t < end.getTime(); t += DAY_MS) {
        days.push(new Date(t).toISOString().slice(0, 10));
      }
      return {
        from,
        to,
        totals: shape(total),
        byPlatform: rows
          .filter((r) => r.platform !== null && r.day === null)
          .map((r) => ({ platform: r.platform as string, ...shape(r) })),
        series: days.map((day) => ({ day, ...shape(byDay.get(day) ?? empty) })),
      };
    });
  }
}
