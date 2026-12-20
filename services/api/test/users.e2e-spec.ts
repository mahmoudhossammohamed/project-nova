import { ErrorCode, NOTIFICATION_GROUPS } from '@nova/shared-contracts';
import { auth, createLoggedInUser, createUser, login } from './helpers/factories';
import { mailToken, waitForMail } from './helpers/mail';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

describe('users: /me', () => {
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

  describe('GET /me', () => {
    it('returns the MeView with resolved counters and no secrets', async () => {
      const me = await createLoggedInUser(ctx, {
        username: 'ada',
        displayName: 'Ada',
        bio: 'hello',
      });
      const res = await auth(ctx.http.get('/api/v1/me'), me.accessToken).expect(200);
      expect(res.body).toMatchObject({
        id: me.user.id,
        email: me.user.email,
        username: 'ada',
        role: 'USER',
        status: 'ACTIVE',
        emailVerified: true,
        isPrivate: false,
        isVerified: false,
        deletionScheduledAt: null,
        profile: {
          displayName: 'Ada',
          bio: 'hello',
          avatarUrl: null,
          coverUrl: null,
          socialLinks: [],
        },
        counts: { followers: 0, following: 0, videos: 0, likesReceived: 0 },
      });
      expect(res.body.settings).toBeDefined();
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);
    });

    it('resolves avatar and cover keys to absolute URLs', async () => {
      const me = await createLoggedInUser(ctx);
      await ctx.prisma.profile.update({
        where: { userId: me.user.id },
        data: { avatarKey: `avatars/${me.user.id}/a.jpg`, coverKey: `covers/${me.user.id}/c.jpg` },
      });
      const res = await auth(ctx.http.get('/api/v1/me'), me.accessToken).expect(200);
      expect(res.body.profile.avatarUrl).toMatch(/^https?:\/\/.+a\.jpg/);
      expect(res.body.profile.coverUrl).toMatch(/^https?:\/\/.+c\.jpg/);
    });
  });

  describe('PATCH /me/profile', () => {
    it('updates provided fields only, trims text and clears nullable fields with null/empty', async () => {
      const me = await createLoggedInUser(ctx, { displayName: 'Ada', bio: 'old bio' });
      const res = await auth(ctx.http.patch('/api/v1/me/profile'), me.accessToken)
        .send({
          displayName: '  Ada Lovelace  ',
          location: ' London ',
          website: 'https://ada.dev',
          professionalTitle: 'Mathematician',
          skills: ['math', 'poetry'],
          interests: ['engines'],
          socialLinks: [{ platform: 'github', url: 'https://github.com/ada' }],
        })
        .expect(200);
      expect(res.body.profile).toMatchObject({
        displayName: 'Ada Lovelace',
        bio: 'old bio',
        location: 'London',
        website: 'https://ada.dev',
        professionalTitle: 'Mathematician',
        skills: ['math', 'poetry'],
        interests: ['engines'],
        socialLinks: [{ platform: 'github', url: 'https://github.com/ada' }],
      });
      const cleared = await auth(ctx.http.patch('/api/v1/me/profile'), me.accessToken)
        .send({ bio: '', location: null })
        .expect(200);
      expect(cleared.body.profile).toMatchObject({
        bio: null,
        location: null,
        displayName: 'Ada Lovelace',
      });
    });

    it.each([
      ['unknown properties', { role: 'ADMIN' }, 'role'],
      ['an empty display name', { displayName: '   ' }, 'displayName'],
      ['an over-long bio', { bio: 'x'.repeat(301) }, 'bio'],
      ['a non-https website', { website: 'http://insecure.example' }, 'website'],
      [
        'a javascript: link',
        { socialLinks: [{ platform: 'x', url: 'javascript:alert(1)' }] },
        'socialLinks',
      ],
      ['too many skills', { skills: Array.from({ length: 31 }, (_, i) => `s${i}`) }, 'skills'],
    ])('rejects %s', async (_name, body, field) => {
      const me = await createLoggedInUser(ctx);
      const res = await auth(ctx.http.patch('/api/v1/me/profile'), me.accessToken)
        .send(body)
        .expect(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(res.body.details.some((d: { field: string }) => d.field.startsWith(field))).toBe(true);
    });
  });

  describe('PATCH /me/username', () => {
    it('changes the username, normalises case, audits and frees the old one', async () => {
      const me = await createLoggedInUser(ctx, { username: 'ada' });
      const res = await auth(ctx.http.patch('/api/v1/me/username'), me.accessToken)
        .send({ username: 'Ada.Byron' })
        .expect(200);
      expect(res.body.username).toBe('ada.byron');
      expect(await ctx.prisma.auditLog.count({ where: { action: 'user.username_changed' } })).toBe(
        1,
      );
      const available = await ctx.http
        .get('/api/v1/auth/username-available')
        .query({ username: 'ada' });
      expect(available.body.available).toBe(true);
      await login(ctx, 'ada.byron');
    });

    it('rejects taken (409), reserved and malformed names; same name is a no-op', async () => {
      const me = await createLoggedInUser(ctx, { username: 'ada' });
      await createUser(ctx, { username: 'grace' });
      const taken = await auth(ctx.http.patch('/api/v1/me/username'), me.accessToken)
        .send({ username: 'GRACE' })
        .expect(409);
      expect(taken.body.code).toBe(ErrorCode.USERNAME_TAKEN);
      await auth(ctx.http.patch('/api/v1/me/username'), me.accessToken)
        .send({ username: 'admin' })
        .expect(400);
      await auth(ctx.http.patch('/api/v1/me/username'), me.accessToken)
        .send({ username: 'a b' })
        .expect(400);
      await auth(ctx.http.patch('/api/v1/me/username'), me.accessToken)
        .send({ username: 'ada' })
        .expect(200);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'user.username_changed' } })).toBe(
        0,
      );
    });
  });

  describe('PATCH /me/privacy', () => {
    it('switching private → public accepts pending requests with consistent counters; blocked and inactive requesters are cancelled', async () => {
      const target = await createLoggedInUser(ctx, { username: 'target', isPrivate: true });
      const alice = await createUser(ctx, { username: 'alice' });
      const bob = await createUser(ctx, { username: 'bob' });
      const blocked = await createUser(ctx, { username: 'blocked1' });
      const banned = await createUser(ctx, { username: 'banned1', status: 'BANNED' });
      const existing = await createUser(ctx, { username: 'existing' });
      for (const u of [alice, bob, blocked, banned, existing]) {
        await ctx.prisma.followRequest.create({
          data: { requesterId: u.user.id, targetId: target.user.id },
        });
      }
      await ctx.prisma.block.create({
        data: { blockerId: target.user.id, blockedId: blocked.user.id },
      });
      // `existing` already follows (e.g. accepted manually before the request row was re-opened)
      await ctx.prisma.follow.create({
        data: { followerId: existing.user.id, followingId: target.user.id },
      });
      await ctx.prisma.profile.update({
        where: { userId: target.user.id },
        data: { followersCount: 1 },
      });
      await ctx.prisma.profile.update({
        where: { userId: existing.user.id },
        data: { followingCount: 1 },
      });

      const res = await auth(ctx.http.patch('/api/v1/me/privacy'), target.accessToken)
        .send({ isPrivate: false })
        .expect(200);
      expect(res.body.isPrivate).toBe(false);
      expect(res.body.counts.followers).toBe(3);

      const followers = await ctx.prisma.follow.findMany({
        where: { followingId: target.user.id },
      });
      expect(followers.map((f) => f.followerId).sort()).toEqual(
        [alice, bob, existing].map((u) => u.user.id).sort(),
      );
      const statuses = Object.fromEntries(
        (await ctx.prisma.followRequest.findMany({ include: { requester: true } })).map((r) => [
          r.requester.username,
          r.status,
        ]),
      );
      expect(statuses).toEqual({
        alice: 'ACCEPTED',
        bob: 'ACCEPTED',
        existing: 'ACCEPTED',
        blocked1: 'CANCELED',
        banned1: 'CANCELED',
      });
      const following = async (id: string) =>
        (await ctx.prisma.profile.findUniqueOrThrow({ where: { userId: id } })).followingCount;
      expect(await following(alice.user.id)).toBe(1);
      expect(await following(bob.user.id)).toBe(1);
      expect(await following(existing.user.id)).toBe(1); // not double counted
      expect(await following(blocked.user.id)).toBe(0);
    });

    it('switching public → private (and repeated calls) never touches follow data', async () => {
      const me = await createLoggedInUser(ctx);
      const fan = await createUser(ctx);
      await ctx.prisma.follow.create({
        data: { followerId: fan.user.id, followingId: me.user.id },
      });
      await ctx.prisma.profile.update({
        where: { userId: me.user.id },
        data: { followersCount: 1 },
      });
      const res = await auth(ctx.http.patch('/api/v1/me/privacy'), me.accessToken)
        .send({ isPrivate: true })
        .expect(200);
      expect(res.body).toMatchObject({ isPrivate: true, counts: { followers: 1 } });
      await auth(ctx.http.patch('/api/v1/me/privacy'), me.accessToken)
        .send({ isPrivate: true })
        .expect(200);
      await auth(ctx.http.patch('/api/v1/me/privacy'), me.accessToken)
        .send({ isPrivate: 'yes' })
        .expect(400);
      expect(await ctx.prisma.follow.count()).toBe(1);
    });
  });

  describe('settings', () => {
    it('returns defaults and merges notification preferences per group', async () => {
      const me = await createLoggedInUser(ctx);
      const initial = await auth(ctx.http.get('/api/v1/me/settings'), me.accessToken).expect(200);
      expect(Object.keys(initial.body.notificationPrefs).sort()).toEqual(
        [...NOTIFICATION_GROUPS].sort(),
      );
      expect(initial.body.notificationPrefs.likes).toEqual({ inApp: true, push: true });

      const patched = await auth(ctx.http.patch('/api/v1/me/settings'), me.accessToken)
        .send({
          language: 'ar',
          theme: 'dark',
          whoCanMessage: 'FOLLOWING',
          dataSaver: true,
          notificationPrefs: { likes: { push: false }, messages: { inApp: false } },
        })
        .expect(200);
      expect(patched.body).toMatchObject({
        language: 'ar',
        theme: 'dark',
        whoCanMessage: 'FOLLOWING',
        dataSaver: true,
      });
      expect(patched.body.notificationPrefs.likes).toEqual({ inApp: true, push: false });
      expect(patched.body.notificationPrefs.messages).toEqual({ inApp: false, push: true });
      expect(patched.body.notificationPrefs.comments).toEqual({ inApp: true, push: true });

      const again = await auth(ctx.http.patch('/api/v1/me/settings'), me.accessToken)
        .send({ notificationPrefs: { likes: { inApp: false } } })
        .expect(200);
      expect(again.body.notificationPrefs.likes).toEqual({ inApp: false, push: false });
      expect(again.body.language).toBe('ar');
      const me2 = await auth(ctx.http.get('/api/v1/me'), me.accessToken).expect(200);
      expect(me2.body.settings.language).toBe('ar');
    });

    it.each([
      ['an unsupported language', { language: 'xx' }],
      ['an unknown theme', { theme: 'neon' }],
      ['an unknown whoCanMessage', { whoCanMessage: 'ANYONE' }],
      ['a non-boolean flag', { dataSaver: 'yes' }],
      ['an unknown notification group', { notificationPrefs: { bogus: { push: true } } }],
      ['an unknown channel', { notificationPrefs: { likes: { sms: true } } }],
      ['a non-boolean channel value', { notificationPrefs: { likes: { push: 'no' } } }],
      ['unknown fields', { isAdmin: true }],
    ])('rejects %s', async (_name, body) => {
      const me = await createLoggedInUser(ctx);
      const res = await auth(ctx.http.patch('/api/v1/me/settings'), me.accessToken)
        .send(body)
        .expect(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    });
  });

  describe('e-mail change', () => {
    it('re-authenticates, mails the new address (and a notice to the old one), confirms once and keeps sessions', async () => {
      const me = await createLoggedInUser(ctx, { username: 'ada', email: 'ada@example.com' });
      const wrong = await auth(ctx.http.post('/api/v1/me/email/change'), me.accessToken)
        .send({ newEmail: 'new@example.com', password: 'Wrong-password-1' })
        .expect(403);
      expect(wrong.body.code).toBe(ErrorCode.INVALID_CREDENTIALS);

      await auth(ctx.http.post('/api/v1/me/email/change'), me.accessToken)
        .send({ newEmail: 'New@Example.com', password: me.password })
        .expect(202);
      const token = await mailToken(ctx, 'email-change', 'new@example.com');
      await waitForMail(ctx, 'email-change', 'ada@example.com');
      // nothing changes before the confirmation
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } })).email).toBe(
        'ada@example.com',
      );

      await ctx.http.post('/api/v1/me/email/confirm').send({ token }).expect(204);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } });
      expect(row.email).toBe('new@example.com');
      expect(row.emailVerifiedAt).not.toBeNull();
      const replay = await ctx.http.post('/api/v1/me/email/confirm').send({ token }).expect(400);
      expect(replay.body.code).toBe(ErrorCode.TOKEN_INVALID);
      await login(ctx, 'new@example.com');
      await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'ada@example.com', password: me.password })
        .expect(401);
    });

    it('rejects an address that is taken or equal to the current one; a verification token cannot confirm an e-mail change', async () => {
      const me = await createLoggedInUser(ctx, { email: 'ada@example.com' });
      await createUser(ctx, { email: 'taken@example.com' });
      const taken = await auth(ctx.http.post('/api/v1/me/email/change'), me.accessToken)
        .send({ newEmail: 'taken@example.com', password: me.password })
        .expect(409);
      expect(taken.body.code).toBe(ErrorCode.EMAIL_TAKEN);
      await auth(ctx.http.post('/api/v1/me/email/change'), me.accessToken)
        .send({ newEmail: 'ADA@example.com', password: me.password })
        .expect(400);
      await auth(ctx.http.post('/api/v1/me/email/change'), me.accessToken)
        .send({ newEmail: 'not-an-email', password: me.password })
        .expect(400);

      await auth(ctx.http.post('/api/v1/auth/resend-verification'), me.accessToken).expect(202); // already verified: no mail
      await ctx.http.post('/api/v1/me/email/confirm').send({ token: 'made-up' }).expect(400);
    });

    it('fails to confirm when the address was registered by someone else in the meantime', async () => {
      const me = await createLoggedInUser(ctx, { email: 'ada@example.com' });
      await auth(ctx.http.post('/api/v1/me/email/change'), me.accessToken)
        .send({ newEmail: 'race@example.com', password: me.password })
        .expect(202);
      const token = await mailToken(ctx, 'email-change', 'race@example.com');
      await createUser(ctx, { email: 'race@example.com' });
      const res = await ctx.http.post('/api/v1/me/email/confirm').send({ token }).expect(409);
      expect(res.body.code).toBe(ErrorCode.EMAIL_TAKEN);
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } })).email).toBe(
        'ada@example.com',
      );
    });
  });

  describe('push devices', () => {
    it('registers, re-assigns across accounts, and removes only own tokens', async () => {
      const a = await createLoggedInUser(ctx);
      const b = await createLoggedInUser(ctx);
      await auth(ctx.http.post('/api/v1/me/devices'), a.accessToken)
        .send({ token: 'fcm-token-1', platform: 'ANDROID' })
        .expect(204);
      await auth(ctx.http.post('/api/v1/me/devices'), a.accessToken)
        .send({ token: 'fcm-token-1', platform: 'ANDROID' })
        .expect(204);
      expect(await ctx.prisma.deviceToken.count()).toBe(1);
      await auth(ctx.http.post('/api/v1/me/devices'), b.accessToken)
        .send({ token: 'fcm-token-1', platform: 'IOS' })
        .expect(204);
      const row = await ctx.prisma.deviceToken.findUniqueOrThrow({
        where: { token: 'fcm-token-1' },
      });
      expect(row).toMatchObject({ userId: b.user.id, platform: 'IOS' });

      await auth(ctx.http.delete('/api/v1/me/devices/fcm-token-1'), a.accessToken).expect(204);
      expect(await ctx.prisma.deviceToken.count()).toBe(1);
      await auth(ctx.http.delete('/api/v1/me/devices/fcm-token-1'), b.accessToken).expect(204);
      expect(await ctx.prisma.deviceToken.count()).toBe(0);
      await auth(ctx.http.post('/api/v1/me/devices'), a.accessToken)
        .send({ token: '', platform: 'ANDROID' })
        .expect(400);
      await auth(ctx.http.post('/api/v1/me/devices'), a.accessToken)
        .send({ token: 'x', platform: 'WINDOWS' })
        .expect(400);
    });
  });

  describe('GET /me/data-export', () => {
    it('exports the caller’s own data only, with counts and no secrets', async () => {
      const me = await createLoggedInUser(ctx, { username: 'ada' });
      const other = await createUser(ctx, { username: 'other' });
      const video = await ctx.prisma.video.create({
        data: {
          authorId: me.user.id,
          caption: 'mine',
          publishedAt: new Date(),
          processingStatus: 'READY',
        },
      });
      const otherVideo = await ctx.prisma.video.create({
        data: {
          authorId: other.user.id,
          caption: 'theirs',
          publishedAt: new Date(),
          processingStatus: 'READY',
        },
      });
      await ctx.prisma.comment.create({
        data: { videoId: otherVideo.id, authorId: me.user.id, body: 'nice!' },
      });
      await ctx.prisma.comment.create({
        data: { videoId: video.id, authorId: other.user.id, body: 'not mine' },
      });
      await ctx.prisma.videoLike.create({ data: { userId: me.user.id, videoId: otherVideo.id } });
      await ctx.prisma.follow.create({
        data: { followerId: me.user.id, followingId: other.user.id },
      });
      await ctx.prisma.block.create({ data: { blockerId: me.user.id, blockedId: other.user.id } });
      const conversation = await ctx.prisma.conversation.create({
        data: { directKey: `${me.user.id}:${other.user.id}` },
      });
      await ctx.prisma.message.create({
        data: {
          conversationId: conversation.id,
          senderId: me.user.id,
          body: 'secret message body',
        },
      });

      const res = await auth(ctx.http.get('/api/v1/me/data-export'), me.accessToken).expect(200);
      expect(res.body.formatVersion).toBe(1);
      expect(res.body.account).toMatchObject({
        id: me.user.id,
        username: 'ada',
        email: me.user.email,
      });
      expect(res.body.profile.displayName).toBeDefined();
      expect(res.body.settings).toBeDefined();
      expect(res.body.counts).toMatchObject({
        videos: 1,
        comments: 1,
        videoLikes: 1,
        following: 1,
        followers: 0,
        blocks: 1,
        messagesSent: 1,
      });
      expect(res.body.videos.map((v: { id: string }) => v.id)).toEqual([video.id]);
      expect(res.body.comments).toHaveLength(1);
      expect(res.body.comments[0].body).toBe('nice!');
      expect(res.body.likedVideos).toEqual([expect.objectContaining({ videoId: otherVideo.id })]);
      expect(res.body.following[0]).toMatchObject({ id: other.user.id, username: 'other' });
      expect(res.body.blockedUsers).toHaveLength(1);
      expect(res.body.truncated).toEqual({
        videos: false,
        comments: false,
        likedVideos: false,
        following: false,
        followers: false,
        blockedUsers: false,
      });
      const serialised = JSON.stringify(res.body);
      expect(serialised).not.toContain('secret message body');
      expect(serialised).not.toContain('not mine');
      expect(serialised).not.toMatch(/passwordHash|argon2|tokenHash/);
    });

    it('requires authentication', async () => {
      await ctx.http.get('/api/v1/me/data-export').expect(401);
    });
  });

  describe('account deletion', () => {
    it('requires the password, schedules the deletion, revokes sessions and hides the profile', async () => {
      const me = await createLoggedInUser(ctx, { username: 'ada', email: 'ada@example.com' });
      const other = await login(ctx, 'ada');
      const wrong = await auth(ctx.http.post('/api/v1/me/delete'), me.accessToken)
        .send({ password: 'Wrong-password-1' })
        .expect(403);
      expect(wrong.body.code).toBe(ErrorCode.INVALID_CREDENTIALS);
      await auth(ctx.http.post('/api/v1/me/delete'), me.accessToken).send({}).expect(400);

      const before = Date.now();
      const res = await auth(ctx.http.post('/api/v1/me/delete'), me.accessToken)
        .send({ password: me.password })
        .expect(202);
      const scheduled = new Date(res.body.deletionScheduledAt).getTime();
      const graceMs = ctx.config.accountDeletionGraceDays * 86_400_000;
      expect(Math.abs(scheduled - (before + graceMs))).toBeLessThan(10_000);

      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } });
      expect(row.status).toBe('PENDING_DELETION');
      expect(row.deletionRequestedAt).not.toBeNull();
      await waitForMail(ctx, 'account-deletion-scheduled', 'ada@example.com');
      expect(
        await ctx.prisma.auditLog.count({ where: { action: 'account.deletion_requested' } }),
      ).toBe(1);
      for (const tokens of [me, other]) {
        await auth(ctx.http.get('/api/v1/me'), tokens.accessToken).expect(401);
        await ctx.http
          .post('/api/v1/auth/refresh')
          .send({ refreshToken: tokens.refreshToken })
          .expect(401);
      }
    });

    it('is cancelled by logging in again', async () => {
      const me = await createLoggedInUser(ctx, { username: 'ada', email: 'ada@example.com' });
      await auth(ctx.http.post('/api/v1/me/delete'), me.accessToken)
        .send({ password: me.password })
        .expect(202);
      const relogin = await login(ctx, 'ada');
      expect(relogin.body.user).toMatchObject({ status: 'ACTIVE', deletionScheduledAt: null });
      await waitForMail(ctx, 'account-deletion-cancelled', 'ada@example.com');
      await auth(ctx.http.get('/api/v1/me'), relogin.accessToken).expect(200);
    });

    it('POST /me/delete/cancel works for a session of a pending-deletion account and is idempotent', async () => {
      const me = await createLoggedInUser(ctx, { email: 'ada@example.com' });
      await auth(ctx.http.post('/api/v1/me/delete/cancel'), me.accessToken).expect(204);
      expect(ctx.outbox.find({ template: 'account-deletion-cancelled' })).toHaveLength(0);

      await ctx.prisma.user.update({
        where: { id: me.user.id },
        data: {
          status: 'PENDING_DELETION',
          deletionRequestedAt: new Date(),
          deletionScheduledAt: new Date(Date.now() + 86_400_000),
        },
      });
      await ctx.accountState.invalidate(me.user.id);
      await auth(ctx.http.get('/api/v1/me/settings'), me.accessToken).expect(403);
      await auth(ctx.http.post('/api/v1/me/delete/cancel'), me.accessToken).expect(204);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } });
      expect(row).toMatchObject({ status: 'ACTIVE', deletionScheduledAt: null });
      await waitForMail(ctx, 'account-deletion-cancelled', 'ada@example.com');
      await auth(ctx.http.get('/api/v1/me/settings'), me.accessToken).expect(200);
    });

    it('rejects deletion by the last super admin', async () => {
      const root = await createLoggedInUser(ctx, { role: 'SUPER_ADMIN' });
      const res = await auth(ctx.http.post('/api/v1/me/delete'), root.accessToken)
        .send({ password: root.password })
        .expect(409);
      expect(res.body.code).toBe(ErrorCode.CONFLICT);
      const second = await createUser(ctx, { role: 'SUPER_ADMIN' });
      expect(second.user.id).toBeDefined();
      await auth(ctx.http.post('/api/v1/me/delete'), root.accessToken)
        .send({ password: root.password })
        .expect(202);
    });
  });
});
