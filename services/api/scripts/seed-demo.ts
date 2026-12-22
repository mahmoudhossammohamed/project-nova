/**
 * Deterministic demo dataset for local performance checks (docs/architecture/PERFORMANCE.md).
 *
 *   npm run seed:demo -w @nova/api            # ~5k users, 20k videos, ...
 *   DEMO_SCALE=0.1 npm run seed:demo -w @nova/api
 *   DEMO_LOGIN_PASSWORD='Str0ng!Passw0rd' npm run seed:demo -w @nova/api   # user0..49 can sign in
 *
 * Refuses to run in production or against a database whose name does not look disposable. The same
 * `DEMO_SEED` (default 1) always produces the same rows. Existing demo rows are replaced.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { loadEnvFiles } from '../src/config/load-env';
import { splitDatabaseUrl } from '../src/database/prisma.service';
import {
  MessageType,
  NotificationType,
  PrismaClient,
  ProcessingStatus,
} from '../src/generated/prisma/client';

const CHUNK = 5000;

/** mulberry32: tiny seeded PRNG so every run generates identical data. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main(): Promise<void> {
  loadEnvFiles();
  if (process.env.NODE_ENV === 'production') {
    throw new Error('seed-demo refuses to run when NODE_ENV=production');
  }
  const url = process.env.DATABASE_URL ?? 'postgresql://nova:nova@localhost:5432/nova_api_dev';
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!/(dev|test|demo|perf|local)/i.test(dbName)) {
    throw new Error(
      `seed-demo refuses database "${dbName}" (name must contain dev|test|demo|perf|local)`,
    );
  }

  const scale = Number(process.env.DEMO_SCALE ?? '1');
  const random = rng(Number(process.env.DEMO_SEED ?? '1'));
  const int = (max: number) => Math.floor(random() * max);
  const counts = {
    users: Math.round(5000 * scale),
    videos: Math.round(20000 * scale),
    follows: Math.round(120000 * scale),
    likes: Math.round(250000 * scale),
    comments: Math.round(80000 * scale),
    notifications: Math.round(60000 * scale),
    conversations: Math.round(3000 * scale),
    messages: Math.round(60000 * scale),
    hashtags: Math.max(20, Math.round(600 * scale)),
  };

  const { connectionString, schema } = splitDatabaseUrl(url);
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }, { schema }) });
  const t0 = Date.now();
  const log = (msg: string) =>
    console.log(`[seed-demo] +${((Date.now() - t0) / 1000).toFixed(1)}s ${msg}`);
  // Deterministic v4-shaped UUIDs (the PRNG, not crypto), so ids are stable between runs.
  const uuid = () => {
    const hex = Array.from({ length: 32 }, () => int(16).toString(16)).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  };
  const chunked = async <T>(rows: T[], insert: (batch: T[]) => Promise<unknown>) => {
    for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
  };
  const zipf = (n: number) => Math.min(n - 1, Math.floor(n * random() ** 3)); // popular ids first
  const daysAgo = (d: number) => new Date(Date.UTC(2026, 11, 1) - d * 86_400_000);

  try {
    log('clearing previous demo data');
    // Conversations do not cascade from users; delete demo ones (and ones orphaned by earlier runs)
    // first, otherwise the deterministic ids collide on re-runs.
    await prisma.conversation.deleteMany({
      where: {
        OR: [
          { participants: { some: { user: { email: { endsWith: '@demo.nova.test' } } } } },
          { participants: { none: {} } },
        ],
      },
    });
    await prisma.user.deleteMany({ where: { email: { endsWith: '@demo.nova.test' } } });
    await prisma.hashtag.deleteMany({ where: { tag: { startsWith: 'demo' } } });
    await prisma.category.deleteMany({ where: { slug: { startsWith: 'demo-' } } });

    const categories = Array.from({ length: 12 }, (_, i) => ({
      id: uuid(),
      name: `Demo ${i + 1}`,
      slug: `demo-${i + 1}`,
      sortOrder: i,
    }));
    await prisma.category.createMany({ data: categories });

    const users = Array.from({ length: counts.users }, (_, i) => ({
      id: uuid(),
      email: `user${i}@demo.nova.test`,
      username: `demo_user_${i}`,
      passwordHash: 'not-a-real-hash',
      emailVerifiedAt: daysAgo(400),
      createdAt: daysAgo(400 - (i % 400)),
      lastActiveAt: daysAgo(i % 30),
      isPrivate: i % 20 === 0,
    }));
    await chunked(users, (data) => prisma.user.createMany({ data }));
    // Optional login credentials for load tests (scripts/load-test.mjs): one argon2 hash shared by
    // the first DEMO_LOGIN_USERS demo accounts. Without DEMO_LOGIN_PASSWORD nobody can sign in.
    const loginPassword = process.env.DEMO_LOGIN_PASSWORD;
    if (loginPassword) {
      const loginUsers = Math.min(users.length, Number(process.env.DEMO_LOGIN_USERS ?? '50'));
      const passwordHash = await argon2.hash(loginPassword, { type: argon2.argon2id });
      await prisma.user.updateMany({
        where: { id: { in: users.slice(0, loginUsers).map((u) => u.id) } },
        data: { passwordHash },
      });
      log(`login enabled for user0..user${loginUsers - 1}`);
    }
    await chunked(users, (batch) =>
      prisma.profile.createMany({
        data: batch.map((u, i) => ({ userId: u.id, displayName: `Demo User ${i} ${u.username}` })),
      }),
    );
    await chunked(users, (batch) =>
      prisma.userSettings.createMany({ data: batch.map((u) => ({ userId: u.id })) }),
    );
    log(`users: ${users.length}`);

    const hashtags = Array.from({ length: counts.hashtags }, (_, i) => ({
      id: uuid(),
      tag: `demo${i}tag`,
    }));
    await prisma.hashtag.createMany({ data: hashtags });

    const videos = Array.from({ length: counts.videos }, (_, i) => {
      const id = uuid();
      return {
        id,
        authorId: users[zipf(users.length)]!.id,
        categoryId: categories[i % categories.length]!.id,
        caption: `Demo video ${i} about topic ${i % 97} #demo${i % hashtags.length}tag`,
        processingStatus: ProcessingStatus.READY,
        hlsMasterKey: `videos/${id}/hls/master.m3u8`,
        mp4Key: `videos/${id}/mp4/720p.mp4`,
        thumbnailKey: `videos/${id}/thumb.jpg`,
        durationMs: 5000 + int(55_000),
        width: 720,
        height: 1280,
        publishedAt: daysAgo(int(180)),
        viewsCount: int(100_000),
        likesCount: 0,
        commentsCount: 0,
        trendingScore: random() * 100,
        createdAt: daysAgo(int(180)),
      };
    });
    await chunked(videos, (data) => prisma.video.createMany({ data }));
    const links = videos.flatMap((v, i) => [
      { videoId: v.id, hashtagId: hashtags[i % hashtags.length]!.id },
      ...(i % 3 === 0 ? [{ videoId: v.id, hashtagId: hashtags[zipf(hashtags.length)]!.id }] : []),
    ]);
    const uniqueLinks = [...new Map(links.map((l) => [`${l.videoId}${l.hashtagId}`, l])).values()];
    await chunked(uniqueLinks, (data) => prisma.videoHashtag.createMany({ data }));
    log(`videos: ${videos.length}, hashtag links: ${uniqueLinks.length}`);

    const follows = new Map<string, { followerId: string; followingId: string; createdAt: Date }>();
    while (follows.size < counts.follows) {
      const followerId = users[int(users.length)]!.id;
      const followingId = users[zipf(users.length)]!.id;
      if (followerId !== followingId) {
        follows.set(`${followerId}${followingId}`, {
          followerId,
          followingId,
          createdAt: daysAgo(int(300)),
        });
      }
    }
    await chunked([...follows.values()], (data) => prisma.follow.createMany({ data }));
    log(`follows: ${follows.size}`);

    const likes = new Map<string, { userId: string; videoId: string; createdAt: Date }>();
    while (likes.size < counts.likes) {
      const userId = users[int(users.length)]!.id;
      const videoId = videos[zipf(videos.length)]!.id;
      likes.set(`${userId}${videoId}`, { userId, videoId, createdAt: daysAgo(int(180)) });
    }
    await chunked([...likes.values()], (data) => prisma.videoLike.createMany({ data }));
    log(`likes: ${likes.size}`);

    const comments = Array.from({ length: counts.comments }, (_, i) => ({
      id: uuid(),
      videoId: videos[zipf(videos.length)]!.id,
      authorId: users[int(users.length)]!.id,
      body: `Demo comment ${i}`,
      createdAt: daysAgo(int(180)),
    }));
    await chunked(comments, (data) => prisma.comment.createMany({ data }));
    log(`comments: ${comments.length}`);

    const notificationTypes = [
      NotificationType.NEW_FOLLOWER,
      NotificationType.VIDEO_LIKE,
      NotificationType.COMMENT,
    ];
    const notifications = Array.from({ length: counts.notifications }, (_, i) => ({
      userId: users[zipf(users.length)]!.id,
      actorId: users[int(users.length)]!.id,
      type: notificationTypes[i % notificationTypes.length]!,
      entityType: 'video',
      entityId: videos[int(videos.length)]!.id,
      readAt: i % 3 === 0 ? daysAgo(1) : null,
      createdAt: daysAgo(int(90)),
    }));
    await chunked(notifications, (data) => prisma.notification.createMany({ data }));
    log(`notifications: ${notifications.length}`);

    const directKeys = new Map<string, { id: string; a: string; b: string }>();
    while (directKeys.size < counts.conversations) {
      const a = users[zipf(users.length)]!.id;
      const b = users[int(users.length)]!.id;
      if (a === b) continue;
      directKeys.set(a < b ? `${a}:${b}` : `${b}:${a}`, { id: uuid(), a, b });
    }
    const conversations = [...directKeys.entries()].map(([directKey, c]) => ({ ...c, directKey }));
    await chunked(conversations, (batch) =>
      prisma.conversation.createMany({
        data: batch.map((c) => ({ id: c.id, directKey: c.directKey })),
      }),
    );
    await chunked(
      conversations.flatMap((c) => [
        { conversationId: c.id, userId: c.a },
        { conversationId: c.id, userId: c.b },
      ]),
      (data) => prisma.conversationParticipant.createMany({ data }),
    );
    const messages = Array.from({ length: counts.messages }, (_, i) => {
      const c = conversations[i % conversations.length]!;
      return {
        id: uuid(),
        conversationId: c.id,
        senderId: i % 2 === 0 ? c.a : c.b,
        type: MessageType.TEXT,
        body: `Demo message ${i}`,
        createdAt: new Date(Date.UTC(2026, 10, 1) + i * 60_000),
      };
    });
    await chunked(messages, (data) => prisma.message.createMany({ data }));
    log(`conversations: ${conversations.length}, messages: ${messages.length}`);

    // Counters, derived from the rows so the counter oracle stays consistent.
    await prisma.$executeRaw`UPDATE videos v SET "likesCount" = s.c FROM (SELECT "videoId", count(*)::int c FROM video_likes GROUP BY 1) s WHERE s."videoId" = v.id`;
    await prisma.$executeRaw`UPDATE videos v SET "commentsCount" = s.c FROM (SELECT "videoId", count(*)::int c FROM comments WHERE "deletedAt" IS NULL GROUP BY 1) s WHERE s."videoId" = v.id`;
    await prisma.$executeRaw`UPDATE profiles p SET "followersCount" = s.c FROM (SELECT "followingId", count(*)::int c FROM follows GROUP BY 1) s WHERE s."followingId" = p."userId"`;
    await prisma.$executeRaw`UPDATE profiles p SET "followingCount" = s.c FROM (SELECT "followerId", count(*)::int c FROM follows GROUP BY 1) s WHERE s."followerId" = p."userId"`;
    await prisma.$executeRaw`UPDATE profiles p SET "videosCount" = s.c FROM (SELECT "authorId", count(*)::int c FROM videos WHERE "publishedAt" IS NOT NULL AND "deletedAt" IS NULL GROUP BY 1) s WHERE s."authorId" = p."userId"`;
    await prisma.$executeRaw`UPDATE hashtags h SET "videosCount" = s.c FROM (SELECT "hashtagId", count(*)::int c FROM video_hashtags GROUP BY 1) s WHERE s."hashtagId" = h.id`;
    await prisma.$executeRaw`UPDATE conversation_participants cp SET "unreadCount" = 0`;
    await prisma.$executeRaw`UPDATE conversations c SET "lastMessageId" = m.id, "lastMessageAt" = m."createdAt" FROM (SELECT DISTINCT ON ("conversationId") id, "conversationId", "createdAt" FROM messages ORDER BY "conversationId", "createdAt" DESC, id DESC) m WHERE m."conversationId" = c.id`;
    await prisma.$executeRaw`ANALYZE`;
    log('counters recomputed, ANALYZE done');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`[seed-demo] failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
