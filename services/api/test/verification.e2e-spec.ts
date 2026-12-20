import { randomUUID } from 'node:crypto';
import { ErrorCode } from '@nova/shared-contracts';
import { createLoggedInUser } from './helpers/factories';
import { as, createStaff } from './helpers/b4';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

describe('verified-badge flow', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
  });

  const setFlag = (token: { accessToken: string }, value: boolean) =>
    as(ctx, token).put('/admin/settings/verification.enabled', { value }).expect(200);

  async function upload(ownerId: string, purpose = 'VERIFICATION_DOCUMENT') {
    const id = randomUUID();
    return ctx.prisma.mediaAsset.create({
      data: {
        id,
        ownerId,
        purpose: purpose as 'VERIFICATION_DOCUMENT',
        key: `verification/${ownerId}/${id}.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 1000,
        status: 'UPLOADED',
        isPrivate: true,
        uploadedAt: new Date(),
      },
    });
  }

  it('is switched by the feature flag, allows one pending request, and approval/rejection update the badge', async () => {
    const staff = await createStaff(ctx);
    const user = await createLoggedInUser(ctx);
    const me = as(ctx, user);
    await setFlag(staff.superAdmin, false);
    await me
      .get('/me/verification')
      .expect(404)
      .expect((r) => expect(r.body.code).toBe(ErrorCode.FEATURE_DISABLED));
    await setFlag(staff.superAdmin, true);
    expect((await me.get('/me/verification').expect(200)).body).toMatchObject({
      isVerified: false,
      request: null,
    });

    const doc = await upload(user.user.id);
    const body = {
      category: 'creator',
      fullName: 'Test Person',
      statement: 'I am a public creator with many followers.',
      links: ['https://example.com/me'],
      documentUploadIds: [doc.id],
    };
    await me.post('/me/verification', { ...body, links: ['javascript:alert(1)'] }).expect(400);
    const wrong = await upload(user.user.id, 'AVATAR');
    await me.post('/me/verification', { ...body, documentUploadIds: [wrong.id] }).expect(400);
    const other = await createLoggedInUser(ctx);
    const foreign = await upload(other.user.id);
    await me.post('/me/verification', { ...body, documentUploadIds: [foreign.id] }).expect(404);

    const created = (await me.post('/me/verification', body).expect(201)).body;
    expect(created.status).toBe('PENDING');
    await me.post('/me/verification', body).expect(409);
    expect(
      (await ctx.prisma.mediaAsset.findUniqueOrThrow({ where: { id: doc.id } })).claimedAt,
    ).not.toBeNull();

    await as(ctx, staff.moderator).get('/admin/verification-requests').expect(403);
    const queue = (
      await as(ctx, staff.admin).get('/admin/verification-requests?status=PENDING').expect(200)
    ).body;
    expect(queue.total).toBe(1);
    expect(queue.items[0].submittedInfo.documents.length).toBe(1);

    await as(ctx, staff.admin)
      .post(`/admin/verification-requests/${created.id}/reject`, { note: 'x' })
      .expect(400);
    await as(ctx, staff.admin)
      .post(`/admin/verification-requests/${created.id}/reject`, { note: 'Not enough evidence' })
      .expect(200);
    expect(
      (await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).isVerified,
    ).toBe(false);
    await as(ctx, staff.admin)
      .post(`/admin/verification-requests/${created.id}/approve`, {})
      .expect(409);

    const doc2 = await upload(user.user.id);
    const second = (
      await me.post('/me/verification', { ...body, documentUploadIds: [doc2.id] }).expect(201)
    ).body;
    await as(ctx, staff.admin)
      .post(`/admin/verification-requests/${second.id}/approve`, { note: 'ok' })
      .expect(200);
    const verified = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
    expect(verified.isVerified).toBe(true);
    expect(verified.verifiedAt).not.toBeNull();
    await me.post('/me/verification', body).expect(409);
    expect(
      await ctx.prisma.auditLog.count({
        where: { action: { in: ['admin.verification.reject', 'admin.user.verify'] } },
      }),
    ).toBe(2);
    expect(
      await ctx.prisma.notification.count({ where: { userId: user.user.id } }),
    ).toBeGreaterThanOrEqual(1);

    // revocation goes through the users endpoint
    await as(ctx, staff.admin)
      .post(`/admin/users/${user.user.id}/revoke-verification`)
      .expect((r) => expect([200, 201]).toContain(r.status));
    expect(
      (await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).isVerified,
    ).toBe(false);
  });
});
