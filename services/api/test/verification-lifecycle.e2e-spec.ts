import { randomUUID } from 'node:crypto';
import { ErrorCode } from '@nova/shared-contracts';
import { as, createStaff } from './helpers/b4';
import { createLoggedInUser } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';
import {
  ExpireVerificationsTask,
  PurgeVerificationEvidenceTask,
} from '../src/modules/admin/verification.tasks';
import { UserRole } from '../src/generated/prisma/client';

const DAY = 86_400_000;

describe('verification levels, review workflow, appeals, expiry and evidence retention (e2e)', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp({
      env: {
        VERIFICATION_VALIDITY_DAYS: '365',
        VERIFICATION_EVIDENCE_RETENTION_DAYS: '30',
        VERIFICATION_APPEAL_WINDOW_DAYS: '30',
      },
    });
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  const body = (category: string, documentUploadIds: string[] = []) => ({
    category,
    fullName: 'Test Person',
    statement: 'I am a public creator with many followers.',
    links: ['https://example.com/me'],
    documentUploadIds,
  });

  async function upload(ownerId: string) {
    const id = randomUUID();
    const key = `verification/${ownerId}/${id}.jpg`;
    ctx.storage.seed(key, 'evidence', 'image/jpeg');
    return ctx.prisma.mediaAsset.create({
      data: {
        id,
        ownerId,
        purpose: 'VERIFICATION_DOCUMENT',
        key,
        mimeType: 'image/jpeg',
        sizeBytes: 8,
        status: 'UPLOADED',
        isPrivate: true,
        uploadedAt: new Date(),
      },
    });
  }

  async function world() {
    const staff = await createStaff(ctx);
    // a second administrator so appeals can be routed to a different reviewer
    const admin2 = await createLoggedInUser(ctx, { role: UserRole.ADMIN });
    const user = await createLoggedInUser(ctx);
    await as(ctx, staff.superAdmin)
      .put('/admin/settings/verification.enabled', { value: true })
      .expect(200);
    return { staff, admin2, user, me: as(ctx, user) };
  }

  describe('levels', () => {
    it('reports email, phone, creator, business and badge separately', async () => {
      const { user, me } = await world();
      expect((await me.get('/me/verification').expect(200)).body).toMatchObject({
        isVerified: false,
        accountType: 'PERSONAL',
        levels: { email: true, phone: false, creator: false, business: false, badge: false },
      });
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { phoneVerifiedAt: new Date() },
      });
      expect((await me.get('/me/verification').expect(200)).body.levels.phone).toBe(true);
    });

    it.each([
      ['creator', 'CREATOR', { creator: true, business: false }],
      ['business', 'BUSINESS', { creator: false, business: true }],
      ['organisation', 'BUSINESS', { creator: false, business: true }],
      ['public_figure', 'PERSONAL', { creator: false, business: false }],
    ])(
      'approving a "%s" request sets account type %s and NEVER the role',
      async (category, accountType, levels) => {
        const { staff, user, me } = await world();
        const created = (await me.post('/me/verification', body(category)).expect(201)).body;
        await as(ctx, staff.admin)
          .post(`/admin/verification-requests/${created.id}/approve`, {})
          .expect(200);
        const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
        expect(row.accountType).toBe(accountType);
        expect(row.isVerified).toBe(true);
        expect(row.role).toBe('USER');
        const mine = (await me.get('/me/verification').expect(200)).body;
        expect(mine.levels).toMatchObject({ ...levels, badge: true });
        // verification grants no administrative access
        await me.get('/admin/users').expect(403);
        await me.get('/admin/verification-requests').expect(403);
        await me.patch(`/admin/users/${user.user.id}/role`, { role: 'ADMIN' }).expect(403);
      },
    );

    it('revoking the badge also drops the creator / business status', async () => {
      const { staff, user, me } = await world();
      const created = (await me.post('/me/verification', body('business')).expect(201)).body;
      await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${created.id}/approve`, {})
        .expect(200);
      await as(ctx, staff.admin)
        .post(`/admin/users/${user.user.id}/revoke-verification`)
        .expect(200);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
      expect([row.isVerified, row.accountType]).toEqual([false, 'PERSONAL']);
    });
  });

  describe('review rules', () => {
    it('a reviewer cannot decide their own request; moderators cannot review at all', async () => {
      const { staff } = await world();
      await ctx.prisma.verificationRequest.create({
        data: { userId: staff.admin.user.id, category: 'creator', submittedInfo: {} },
      });
      const mine = await ctx.prisma.verificationRequest.findFirstOrThrow({
        where: { userId: staff.admin.user.id },
      });
      const res = await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${mine.id}/approve`, {})
        .expect(403);
      expect(res.body.code).toBe(ErrorCode.INSUFFICIENT_PERMISSIONS);
      await as(ctx, staff.moderator)
        .post(`/admin/verification-requests/${mine.id}/approve`, {})
        .expect(403);
      // another administrator may
      await as(ctx, staff.superAdmin)
        .post(`/admin/verification-requests/${mine.id}/approve`, {})
        .expect(200);
    });

    it('approval sets an expiry, rejection stores the reason and shows it to the user', async () => {
      const { staff, me } = await world();
      const first = (await me.post('/me/verification', body('creator')).expect(201)).body;
      await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${first.id}/reject`, {
          note: 'Profile has too few public posts',
        })
        .expect(200);
      const rejected = (await me.get('/me/verification').expect(200)).body.request;
      expect(rejected).toMatchObject({
        status: 'REJECTED',
        reviewNote: 'Profile has too few public posts',
        canAppeal: true,
        expiresAt: null,
      });

      const second = (await me.post('/me/verification', body('creator')).expect(201)).body;
      await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${second.id}/approve`, {})
        .expect(200);
      const approved = await ctx.prisma.verificationRequest.findUniqueOrThrow({
        where: { id: second.id },
      });
      expect(approved.expiresAt!.getTime() - Date.now()).toBeGreaterThan(364 * DAY);
      expect(approved.expiresAt!.getTime() - Date.now()).toBeLessThan(366 * DAY);
    });
  });

  describe('appeals', () => {
    async function rejected() {
      const w = await world();
      const created = (await w.me.post('/me/verification', body('creator')).expect(201)).body;
      await as(ctx, w.staff.admin)
        .post(`/admin/verification-requests/${created.id}/reject`, { note: 'Not enough evidence' })
        .expect(200);
      return { ...w, requestId: created.id as string };
    }

    it('a rejected request can be appealed once; a different reviewer must decide it', async () => {
      const { staff, admin2, me, requestId } = await rejected();
      await me.post(`/me/verification/${requestId}/appeal`, { statement: 'short' }).expect(400);
      const appeal = (
        await me
          .post(`/me/verification/${requestId}/appeal`, {
            statement: 'Here is why the decision was wrong.',
          })
          .expect(201)
      ).body;
      expect(appeal).toMatchObject({ status: 'PENDING', isAppeal: true, category: 'creator' });
      await me
        .post(`/me/verification/${requestId}/appeal`, { statement: 'Appealing a second time.' })
        .expect(409);

      const queued = (
        await as(ctx, staff.admin).get('/admin/verification-requests?status=PENDING').expect(200)
      ).body;
      expect(queued.items[0]).toMatchObject({ isAppeal: true, appealOfId: requestId });
      expect(queued.items[0].appealStatement).toBe('Here is why the decision was wrong.');

      // the reviewer of the original decision may not decide the appeal while another reviewer exists
      const same = await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${appeal.id}/approve`, {})
        .expect(403);
      expect(same.body.code).toBe(ErrorCode.INSUFFICIENT_PERMISSIONS);
      await as(ctx, admin2)
        .post(`/admin/verification-requests/${appeal.id}/approve`, { note: 'Appeal accepted' })
        .expect(200);
      expect(
        (await ctx.prisma.user.findUniqueOrThrow({ where: { id: staff.user.user.id } })).isVerified,
      ).toBe(false);
    });

    it('only the owner can appeal, only rejected requests, only inside the window', async () => {
      const { me, requestId, staff } = await rejected();
      // someone else's request answers exactly like a missing one (no IDOR oracle)
      const other = await createLoggedInUser(ctx);
      const foreign = await as(ctx, other)
        .post(`/me/verification/${requestId}/appeal`, { statement: 'This is not mine at all.' })
        .expect(404);
      const missing = await as(ctx, other)
        .post(`/me/verification/${randomUUID()}/appeal`, { statement: 'This is not mine at all.' })
        .expect(404);
      expect(foreign.body.code).toBe(missing.body.code);

      await ctx.prisma.verificationRequest.update({
        where: { id: requestId },
        data: { reviewedAt: new Date(Date.now() - 31 * DAY) },
      });
      expect((await me.get('/me/verification').expect(200)).body.request.canAppeal).toBe(false);
      await me
        .post(`/me/verification/${requestId}/appeal`, { statement: 'Too late but trying anyway.' })
        .expect(409);

      // an approved request cannot be appealed
      const pending = (await me.post('/me/verification', body('creator')).expect(201)).body;
      await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${pending.id}/approve`, {})
        .expect(200);
      await me
        .post(`/me/verification/${pending.id}/appeal`, { statement: 'Appealing an approval.' })
        .expect(409);
    });

    it('cannot appeal while another request is pending', async () => {
      const { me, requestId } = await rejected();
      await me.post('/me/verification', body('creator')).expect(201);
      await me
        .post(`/me/verification/${requestId}/appeal`, { statement: 'I still want to appeal this.' })
        .expect(409);
    });
  });

  describe('maintenance', () => {
    it('expires approved verifications: badge and account type are removed and the user is told', async () => {
      const { staff, user, me } = await world();
      const created = (await me.post('/me/verification', body('creator')).expect(201)).body;
      await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${created.id}/approve`, {})
        .expect(200);
      const task = ctx.get<ExpireVerificationsTask>(ExpireVerificationsTask);

      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ expired: 0 });
      await ctx.prisma.verificationRequest.update({
        where: { id: created.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ expired: 1 });
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
      expect([row.isVerified, row.verifiedAt, row.accountType]).toEqual([false, null, 'PERSONAL']);
      expect(
        (await ctx.prisma.verificationRequest.findUniqueOrThrow({ where: { id: created.id } }))
          .status,
      ).toBe('REVOKED');
      expect(await ctx.prisma.auditLog.count({ where: { action: 'verification.expired' } })).toBe(
        1,
      );
      // idempotent, and the user can apply again
      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ expired: 0 });
      await me.post('/me/verification', body('creator')).expect(201);
    });

    it('purges evidence after the retention period but keeps the decision; pending appeals keep it longer', async () => {
      const { staff, user, me } = await world();
      const doc = await upload(user.user.id);
      const created = (await me.post('/me/verification', body('creator', [doc.id])).expect(201))
        .body;
      await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${created.id}/reject`, { note: 'Unclear documents' })
        .expect(200);
      const task = ctx.get<PurgeVerificationEvidenceTask>(PurgeVerificationEvidenceTask);
      const key = doc.key;

      // within the appeal window the evidence stays (rejected requests wait for the appeal window)
      await ctx.prisma.verificationRequest.update({
        where: { id: created.id },
        data: { reviewedAt: new Date(Date.now() - 29 * DAY) },
      });
      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ purged: 0 });
      expect(ctx.storage.objects.has(key)).toBe(true);

      // an appeal is pending: the contested evidence is kept even after the window
      await ctx.prisma.verificationRequest.update({
        where: { id: created.id },
        data: { reviewedAt: new Date(Date.now() - 31 * DAY) },
      });
      const appealRow = await ctx.prisma.verificationRequest.create({
        data: {
          userId: user.user.id,
          category: 'creator',
          appealOfId: created.id,
          submittedInfo: { documentKeys: [key] },
        },
      });
      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ purged: 0 });
      expect(ctx.storage.objects.has(key)).toBe(true);

      // appeal decided: both are purged
      await ctx.prisma.verificationRequest.update({
        where: { id: appealRow.id },
        data: { status: 'REJECTED', reviewedAt: new Date(Date.now() - 40 * DAY) },
      });
      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ purged: 2 });
      expect(ctx.storage.objects.has(key)).toBe(false);
      expect(await ctx.prisma.mediaAsset.count({ where: { key } })).toBe(0);
      const kept = await ctx.prisma.verificationRequest.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(kept.status).toBe('REJECTED');
      expect(kept.reviewNote).toBe('Unclear documents');
      expect(kept.evidencePurgedAt).not.toBeNull();
      expect((kept.submittedInfo as { documentKeys: string[] }).documentKeys).toEqual([]);
      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ purged: 0 });
    });

    it('approved evidence is purged after the retention period', async () => {
      const { staff, user, me } = await world();
      const doc = await upload(user.user.id);
      const created = (await me.post('/me/verification', body('creator', [doc.id])).expect(201))
        .body;
      await as(ctx, staff.admin)
        .post(`/admin/verification-requests/${created.id}/approve`, {})
        .expect(200);
      const task = ctx.get<PurgeVerificationEvidenceTask>(PurgeVerificationEvidenceTask);
      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ purged: 0 });
      await ctx.prisma.verificationRequest.update({
        where: { id: created.id },
        data: { reviewedAt: new Date(Date.now() - 31 * DAY) },
      });
      expect(await task.run({ job: 'x', startedAt: new Date() })).toEqual({ purged: 1 });
      expect(ctx.storage.objects.has(doc.key)).toBe(false);
      // the verification itself stays in force
      expect(
        (await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).isVerified,
      ).toBe(true);
    });
  });

  it('staff see evidence only through short-lived signed URLs, never raw storage keys', async () => {
    const { staff, user, me } = await world();
    const doc = await upload(user.user.id);
    await me.post('/me/verification', body('creator', [doc.id])).expect(201);
    const queue = (await as(ctx, staff.admin).get('/admin/verification-requests').expect(200)).body;
    const documents = queue.items[0].submittedInfo.documents as Array<Record<string, unknown>>;
    expect(documents).toHaveLength(1);
    expect(Object.keys(documents[0]!).sort()).toEqual(['mimeType', 'name', 'url']);
    expect(documents[0]!.url).toMatch(/^https?:\/\/.*sig=/);
    // the applicant only ever sees a count
    const mine = (await me.get('/me/verification').expect(200)).body;
    expect(JSON.stringify(mine)).not.toContain(doc.key);
    expect(mine.request.documentsCount).toBe(1);
  });
});
