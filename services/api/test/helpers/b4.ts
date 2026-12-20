import { randomUUID } from 'node:crypto';
import { UserRole, ProcessingStatus } from '../../src/generated/prisma/client';
import {
  auth,
  createLoggedInUser,
  type CreateUserOptions,
  type TestUser,
  type Tokens,
} from './factories';
import type { TestApp } from './test-app';

export type Logged = TestUser & Tokens;

export const ROLES = [
  UserRole.USER,
  UserRole.MODERATOR,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
] as const;

/** One logged-in user per role plus a regular `target` user. */
export async function createStaff(ctx: TestApp) {
  const make = (role: UserRole, options: CreateUserOptions = {}) =>
    createLoggedInUser(ctx, { role, ...options });
  return {
    user: await make(UserRole.USER),
    moderator: await make(UserRole.MODERATOR),
    admin: await make(UserRole.ADMIN),
    superAdmin: await make(UserRole.SUPER_ADMIN),
  };
}

export async function createVideo(
  ctx: TestApp,
  authorId: string,
  options: { caption?: string; published?: boolean; hashtags?: string[]; categoryId?: string } = {},
) {
  const id = randomUUID();
  const published = options.published ?? true;
  const video = await ctx.prisma.video.create({
    data: {
      id,
      authorId,
      caption: options.caption ?? 'a caption',
      categoryId: options.categoryId ?? null,
      processingStatus: ProcessingStatus.READY,
      sourceKey: `videos/${id}/source.mp4`,
      hlsMasterKey: `videos/${id}/hls/master.m3u8`,
      mp4Key: `videos/${id}/mp4/video.mp4`,
      thumbnailKey: `videos/${id}/thumb.jpg`,
      durationMs: 10_000,
      width: 720,
      height: 1280,
      sizeBytes: 5_000,
      publishedAt: published ? new Date() : null,
    },
  });
  if (published) {
    await ctx.prisma.profile.update({
      where: { userId: authorId },
      data: { videosCount: { increment: 1 } },
    });
  }
  for (const tag of options.hashtags ?? []) {
    const hashtag = await ctx.prisma.hashtag.upsert({
      where: { tag },
      create: { tag, videosCount: 1 },
      update: { videosCount: { increment: 1 } },
    });
    await ctx.prisma.videoHashtag.create({ data: { videoId: id, hashtagId: hashtag.id } });
  }
  return video;
}

export async function createComment(
  ctx: TestApp,
  videoId: string,
  authorId: string,
  body = 'nice video',
  parentId: string | null = null,
) {
  const comment = await ctx.prisma.comment.create({ data: { videoId, authorId, body, parentId } });
  await ctx.prisma.video.update({
    where: { id: videoId },
    data: { commentsCount: { increment: 1 } },
  });
  if (parentId) {
    await ctx.prisma.comment.update({
      where: { id: parentId },
      data: { repliesCount: { increment: 1 } },
    });
  }
  return comment;
}

export const as = (ctx: TestApp, user: { accessToken: string }) => ({
  get: (path: string) => auth(ctx.http.get(`/api/v1${path}`), user.accessToken),
  post: (path: string, body?: object) =>
    auth(ctx.http.post(`/api/v1${path}`).send(body ?? {}), user.accessToken),
  patch: (path: string, body?: object) =>
    auth(ctx.http.patch(`/api/v1${path}`).send(body ?? {}), user.accessToken),
  put: (path: string, body?: object) =>
    auth(ctx.http.put(`/api/v1${path}`).send(body ?? {}), user.accessToken),
  delete: (path: string) => auth(ctx.http.delete(`/api/v1${path}`), user.accessToken),
});
