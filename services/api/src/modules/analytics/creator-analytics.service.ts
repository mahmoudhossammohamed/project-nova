import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { ApiException } from '../../common/errors';
import { MediaUrlService } from '../../common/media/media-url.service';
import { decodeCursor, encodeCursor, clampLimit } from '../../common/pagination';
import type { CreatorRange, CreatorVideosQueryDto } from './dto/analytics.dto';

const RANGE_DAYS: Record<CreatorRange, number> = { '7d': 7, '28d': 28, '90d': 90 };

interface SeriesRow {
  date: Date;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  followersGained: number;
}

const rate = (num: number, views: number) => (views > 0 ? Number((num / views).toFixed(4)) : 0);

/** Creator analytics (§3.12). Everything is computed from event tables; days are UTC and gap-filled. */
@Injectable()
export class CreatorAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaUrlService,
  ) {}

  private window(range: CreatorRange | undefined) {
    return RANGE_DAYS[range ?? '28d'];
  }

  /**
   * Per-day events on the user's live videos in the window. `videoId` null ⇒ all of the user's videos.
   * Likes/comments/shares/saves/views are attributed to the day the *event* happened.
   */
  private async series(userId: string, days: number, videoId: string | null): Promise<SeriesRow[]> {
    const video = videoId ? Prisma.sql`AND v.id = ${videoId}::uuid` : Prisma.empty;
    return this.prisma.$queryRaw<SeriesRow[]>`
      WITH days AS (
        SELECT d::date AS day FROM generate_series(
          (now() AT TIME ZONE 'UTC')::date - (${days}::int - 1), (now() AT TIME ZONE 'UTC')::date, interval '1 day') d
      ), vids AS (
        SELECT v.id FROM videos v WHERE v."authorId" = ${userId}::uuid AND v."deletedAt" IS NULL ${video}
      ), win AS (SELECT (SELECT min(day) FROM days)::timestamp AT TIME ZONE 'UTC' AS since),
      views AS (SELECT (x."createdAt" AT TIME ZONE 'UTC')::date AS day, count(*)::int AS n FROM video_views x
                WHERE x."videoId" IN (SELECT id FROM vids) AND x."createdAt" >= (SELECT since FROM win) GROUP BY 1),
      likes AS (SELECT (x."createdAt" AT TIME ZONE 'UTC')::date AS day, count(*)::int AS n FROM video_likes x
                WHERE x."videoId" IN (SELECT id FROM vids) AND x."createdAt" >= (SELECT since FROM win) GROUP BY 1),
      comments AS (SELECT (x."createdAt" AT TIME ZONE 'UTC')::date AS day, count(*)::int AS n FROM comments x
                WHERE x."videoId" IN (SELECT id FROM vids) AND x."deletedAt" IS NULL AND x."moderationStatus" <> 'REMOVED'
                  AND x."createdAt" >= (SELECT since FROM win) GROUP BY 1),
      shares AS (SELECT (x."createdAt" AT TIME ZONE 'UTC')::date AS day, count(*)::int AS n FROM video_shares x
                WHERE x."videoId" IN (SELECT id FROM vids) AND x."createdAt" >= (SELECT since FROM win) GROUP BY 1),
      saves AS (SELECT (x."createdAt" AT TIME ZONE 'UTC')::date AS day, count(*)::int AS n FROM video_saves x
                WHERE x."videoId" IN (SELECT id FROM vids) AND x."createdAt" >= (SELECT since FROM win) GROUP BY 1),
      follows AS (SELECT (x."createdAt" AT TIME ZONE 'UTC')::date AS day, count(*)::int AS n FROM follows x
                WHERE x."followingId" = ${userId}::uuid AND ${videoId}::text IS NULL
                  AND x."createdAt" >= (SELECT since FROM win) GROUP BY 1)
      SELECT days.day AS date,
             COALESCE(views.n, 0)::int AS views, COALESCE(likes.n, 0)::int AS likes,
             COALESCE(comments.n, 0)::int AS comments, COALESCE(shares.n, 0)::int AS shares,
             COALESCE(saves.n, 0)::int AS saves, COALESCE(follows.n, 0)::int AS "followersGained"
        FROM days
        LEFT JOIN views USING (day) LEFT JOIN likes USING (day) LEFT JOIN comments USING (day)
        LEFT JOIN shares USING (day) LEFT JOIN saves USING (day) LEFT JOIN follows USING (day)
       ORDER BY days.day`;
  }

  private totals(rows: SeriesRow[]) {
    const sum = (k: keyof Omit<SeriesRow, 'date'>) => rows.reduce((acc, r) => acc + r[k], 0);
    const views = sum('views');
    const likes = sum('likes');
    const comments = sum('comments');
    const shares = sum('shares');
    const saves = sum('saves');
    return {
      views,
      likes,
      comments,
      shares,
      saves,
      followersGained: sum('followersGained'),
      engagementRate: rate(likes + comments + shares + saves, views),
    };
  }

  async overview(userId: string, range?: CreatorRange) {
    const rows = await this.series(userId, this.window(range), null);
    return {
      range: range ?? '28d',
      totals: this.totals(rows),
      series: rows.map((r) => ({
        date: r.date.toISOString().slice(0, 10),
        views: r.views,
        likes: r.likes,
        comments: r.comments,
        shares: r.shares,
        followersGained: r.followersGained,
      })),
    };
  }

  async videoDetail(userId: string, videoId: string, range?: CreatorRange) {
    const video = await this.prisma.video.findFirst({
      where: { id: videoId, authorId: userId, deletedAt: null },
      select: {
        id: true,
        caption: true,
        publishedAt: true,
        thumbnailKey: true,
        coverKey: true,
        durationMs: true,
        viewsCount: true,
        likesCount: true,
        commentsCount: true,
        sharesCount: true,
        savesCount: true,
      },
    });
    // 404 for foreign videos too: existence is not disclosed
    if (!video) throw ApiException.notFound('Video not found');
    const [rows, watch] = await Promise.all([
      this.series(userId, this.window(range), videoId),
      this.prisma.$queryRaw<Array<{ avg: number | null; completed: number; total: number }>>`
        SELECT avg("watchedMs")::float8 AS avg,
               count(*) FILTER (WHERE completed)::int AS completed, count(*)::int AS total
          FROM video_views WHERE "videoId" = ${videoId}::uuid`,
    ]);
    const totals = this.totals(rows);
    return {
      video: this.stats(video, await this.media.url(video.coverKey ?? video.thumbnailKey)),
      range: range ?? '28d',
      totals: (({ followersGained: _ignored, ...rest }) => rest)(totals),
      watch: {
        averageWatchMs:
          watch[0]?.avg === null || watch[0] === undefined ? null : Math.round(watch[0].avg),
        completionRate: rate(watch[0]?.completed ?? 0, watch[0]?.total ?? 0),
      },
      series: rows.map((r) => ({
        date: r.date.toISOString().slice(0, 10),
        views: r.views,
        likes: r.likes,
        comments: r.comments,
        shares: r.shares,
        saves: r.saves,
      })),
    };
  }

  private stats(
    v: {
      id: string;
      caption: string;
      publishedAt: Date | null;
      durationMs: number | null;
      viewsCount: number;
      likesCount: number;
      commentsCount: number;
      sharesCount: number;
      savesCount: number;
    },
    thumbnailUrl: string | null,
  ) {
    return {
      id: v.id,
      caption: v.caption,
      thumbnailUrl,
      publishedAt: v.publishedAt?.toISOString() ?? null,
      durationMs: v.durationMs,
      views: v.viewsCount,
      likes: v.likesCount,
      comments: v.commentsCount,
      shares: v.sharesCount,
      saves: v.savesCount,
      engagementRate: rate(
        v.likesCount + v.commentsCount + v.sharesCount + v.savesCount,
        v.viewsCount,
      ),
    };
  }

  /** All-time stats per published video (counters), keyset-paged on the chosen sort. */
  async videos(userId: string, query: CreatorVideosQueryDto) {
    const sort = query.sort ?? 'recent';
    const field = sort === 'views' ? 'viewsCount' : sort === 'likes' ? 'likesCount' : 'publishedAt';
    const limit = clampLimit(query.limit);
    let after: Prisma.VideoWhereInput = {};
    if (query.cursor) {
      const cur = decodeCursor(query.cursor, (raw) => {
        const c = raw as { v?: unknown; id?: unknown };
        const okId = typeof c?.id === 'string' && /^[0-9a-f-]{36}$/i.test(c.id);
        const okV =
          field === 'publishedAt'
            ? typeof c?.v === 'string' && !Number.isNaN(Date.parse(c.v))
            : typeof c?.v === 'number';
        return okId && okV ? (c as { v: string | number; id: string }) : null;
      });
      const value = field === 'publishedAt' ? new Date(cur.v as string) : (cur.v as number);
      after = { OR: [{ [field]: { lt: value } }, { [field]: value, id: { lt: cur.id } }] };
    }
    const rows = await this.prisma.video.findMany({
      where: { authorId: userId, deletedAt: null, publishedAt: { not: null }, AND: [after] },
      orderBy: [{ [field]: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const thumbs = await this.media.urls(page.map((v) => v.coverKey ?? v.thumbnailKey));
    const last = page[page.length - 1];
    return {
      items: page.map((v) => this.stats(v, thumbs.get(v.coverKey ?? v.thumbnailKey ?? '') ?? null)),
      nextCursor:
        hasMore && last
          ? encodeCursor({
              v:
                field === 'publishedAt'
                  ? last.publishedAt!.toISOString()
                  : last[field as 'viewsCount' | 'likesCount'],
              id: last.id,
            })
          : null,
    };
  }
}
