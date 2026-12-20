import type { TestApp } from './test-app';

/**
 * Counter oracle: every denormalised counter must equal what the base tables say.
 * `live comments` = not soft-deleted and not moderation-REMOVED (see docs/architecture/DATABASE.md).
 */
const COUNTER_QUERIES: Record<string, string> = {
  'video.likesCount': `SELECT v.id::text AS id, v."likesCount" AS stored,
      (SELECT count(*) FROM video_likes l WHERE l."videoId" = v.id)::int AS expected FROM videos v`,
  'video.savesCount': `SELECT v.id::text AS id, v."savesCount" AS stored,
      (SELECT count(*) FROM video_saves s WHERE s."videoId" = v.id)::int AS expected FROM videos v`,
  'video.commentsCount': `SELECT v.id::text AS id, v."commentsCount" AS stored,
      (SELECT count(*) FROM comments c WHERE c."videoId" = v.id AND c."deletedAt" IS NULL
         AND c."moderationStatus" <> 'REMOVED')::int AS expected FROM videos v`,
  'comment.likesCount': `SELECT c.id::text AS id, c."likesCount" AS stored,
      (SELECT count(*) FROM comment_likes l WHERE l."commentId" = c.id)::int AS expected FROM comments c`,
  'comment.repliesCount': `SELECT c.id::text AS id, c."repliesCount" AS stored,
      (SELECT count(*) FROM comments r WHERE r."parentId" = c.id AND r."deletedAt" IS NULL
         AND r."moderationStatus" <> 'REMOVED')::int AS expected FROM comments c`,
  'project.likesCount': `SELECT p.id::text AS id, p."likesCount" AS stored,
      (SELECT count(*) FROM project_likes l WHERE l."projectId" = p.id)::int AS expected FROM projects p`,
  'story.viewsCount': `SELECT s.id::text AS id, s."viewsCount" AS stored,
      (SELECT count(*) FROM story_views w WHERE w."storyId" = s.id)::int AS expected FROM stories s`,
  'profile.followersCount': `SELECT p."userId"::text AS id, p."followersCount" AS stored,
      (SELECT count(*) FROM follows f WHERE f."followingId" = p."userId")::int AS expected FROM profiles p`,
  'profile.followingCount': `SELECT p."userId"::text AS id, p."followingCount" AS stored,
      (SELECT count(*) FROM follows f WHERE f."followerId" = p."userId")::int AS expected FROM profiles p`,
  'profile.likesReceived': `SELECT p."userId"::text AS id, p."likesReceived" AS stored,
      COALESCE((SELECT sum(v."likesCount") FROM videos v WHERE v."authorId" = p."userId"
         AND v."deletedAt" IS NULL), 0)::int AS expected FROM profiles p`,
  'hashtag.videosCount': `SELECT h.id::text AS id, h."videosCount" AS stored,
      (SELECT count(*) FROM video_hashtags vh JOIN videos v ON v.id = vh."videoId"
         WHERE vh."hashtagId" = h.id AND v."deletedAt" IS NULL AND v."moderationStatus" <> 'REMOVED')::int AS expected FROM hashtags h`,
  'case.reportsCount': `SELECT m.id::text AS id, m."reportsCount" AS stored,
      (SELECT count(*) FROM reports r WHERE r."caseId" = m.id)::int AS expected FROM moderation_cases m`,
};

/** Only checked with `{ videosCount: true }`: many specs insert published videos directly without bumping it. */
const VIDEOS_COUNT_QUERIES: Record<string, string> = {
  'profile.videosCount': `SELECT p."userId"::text AS id, p."videosCount" AS stored,
      (SELECT count(*) FROM videos v WHERE v."authorId" = p."userId" AND v."deletedAt" IS NULL
         AND v."publishedAt" IS NOT NULL AND v."moderationStatus" <> 'REMOVED')::int AS expected FROM profiles p`,
};

interface CounterRow {
  id: string;
  stored: number;
  expected: number;
}

/** Counters whose stored value differs from the oracle: `{ 'video.likesCount': [{id, stored, expected}] }`. */
export async function counterMismatches(
  ctx: TestApp,
  options: { videosCount?: boolean } = {},
): Promise<Record<string, CounterRow[]>> {
  const result: Record<string, CounterRow[]> = {};
  const queries = { ...COUNTER_QUERIES, ...(options.videosCount ? VIDEOS_COUNT_QUERIES : {}) };
  for (const [name, sql] of Object.entries(queries)) {
    const rows = await ctx.prisma.$queryRawUnsafe<CounterRow[]>(sql);
    const bad = rows.filter((row) => row.stored !== row.expected);
    if (bad.length > 0) result[name] = bad;
  }
  return result;
}

/** Overwrites every stored counter with the oracle value (use after seeding raw rows). */
export async function syncCounters(ctx: TestApp): Promise<void> {
  const statements = [
    `UPDATE videos v SET "likesCount" = (SELECT count(*) FROM video_likes l WHERE l."videoId" = v.id)`,
    `UPDATE videos v SET "savesCount" = (SELECT count(*) FROM video_saves s WHERE s."videoId" = v.id)`,
    `UPDATE comments c SET "likesCount" = (SELECT count(*) FROM comment_likes l WHERE l."commentId" = c.id)`,
    `UPDATE comments c SET "repliesCount" = (SELECT count(*) FROM comments r WHERE r."parentId" = c.id
       AND r."deletedAt" IS NULL AND r."moderationStatus" <> 'REMOVED')`,
    `UPDATE videos v SET "commentsCount" = (SELECT count(*) FROM comments c WHERE c."videoId" = v.id
       AND c."deletedAt" IS NULL AND c."moderationStatus" <> 'REMOVED')`,
    `UPDATE projects p SET "likesCount" = (SELECT count(*) FROM project_likes l WHERE l."projectId" = p.id)`,
    `UPDATE stories s SET "viewsCount" = (SELECT count(*) FROM story_views w WHERE w."storyId" = s.id)`,
    `UPDATE profiles p SET "followersCount" = (SELECT count(*) FROM follows f WHERE f."followingId" = p."userId"),
       "followingCount" = (SELECT count(*) FROM follows f WHERE f."followerId" = p."userId"),
       "likesReceived" = COALESCE((SELECT sum(v."likesCount") FROM videos v
         WHERE v."authorId" = p."userId" AND v."deletedAt" IS NULL), 0)`,
    `UPDATE hashtags h SET "videosCount" = (SELECT count(*) FROM video_hashtags vh JOIN videos v ON v.id = vh."videoId"
       WHERE vh."hashtagId" = h.id AND v."deletedAt" IS NULL AND v."moderationStatus" <> 'REMOVED')`,
    `UPDATE profiles p SET "videosCount" = (SELECT count(*) FROM videos v WHERE v."authorId" = p."userId"
       AND v."deletedAt" IS NULL AND v."publishedAt" IS NOT NULL AND v."moderationStatus" <> 'REMOVED')`,
    `UPDATE moderation_cases m SET "reportsCount" = (SELECT count(*) FROM reports r WHERE r."caseId" = m.id)`,
  ];
  for (const statement of statements) await ctx.prisma.$executeRawUnsafe(statement);
}
