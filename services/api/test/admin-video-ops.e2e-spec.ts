import { createLoggedInUser } from './helpers/factories';
import { createB1App, type B1App } from './helpers/b1-app';
import { as, createStaff, createVideo } from './helpers/b4';
import { resetDb } from './helpers/test-app';

describe('admin: video reprocess and activity tracking', () => {
  let ctx: B1App;
  beforeAll(async () => {
    ctx = await createB1App();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
    ctx.jobs.length = 0;
    ctx.queueFails.value = false;
  });

  it('re-enqueues processing from the source, audits it and reverts when the queue is down', async () => {
    const staff = await createStaff(ctx);
    const author = await createLoggedInUser(ctx);
    const video = await createVideo(ctx, author.user.id);
    await ctx.prisma.video.update({
      where: { id: video.id },
      data: { processingStatus: 'FAILED', processingError: 'boom' },
    });

    await as(ctx, staff.user).post(`/admin/videos/${video.id}/reprocess`).expect(403);
    ctx.queueFails.value = true;
    await as(ctx, staff.admin).post(`/admin/videos/${video.id}/reprocess`).expect(503);
    expect(
      (await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } })).processingStatus,
    ).toBe('FAILED');

    ctx.queueFails.value = false;
    await as(ctx, staff.admin).post(`/admin/videos/${video.id}/reprocess`).expect(200);
    expect(ctx.jobs).toHaveLength(1);
    expect(ctx.jobs[0].data).toMatchObject({ videoId: video.id, sourceKey: video.sourceKey });
    const after = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
    expect([after.processingStatus, after.processingError]).toEqual(['UPLOADED', null]);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'admin.video.reprocess' } })).toBe(2); // attempts are audited, including the one the queue rejected
  });

  it('records one daily-activity row per user and day, throttled', async () => {
    const user = await createLoggedInUser(ctx);
    for (let i = 0; i < 3; i += 1) await as(ctx, user).get('/me').expect(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(await ctx.prisma.userDailyActivity.count({ where: { userId: user.user.id } })).toBe(1);
  });
});
