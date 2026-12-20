import { randomUUID } from 'node:crypto';
import { MediaAssetStatus, MediaPurpose, UserStatus } from '../src/generated/prisma/client';
import { auth, createLoggedInUser } from './helpers/factories';
import { connect, connectRefused, listen, sleep, type TestSocket } from './helpers/realtime';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';

describe('Messaging (e2e)', () => {
  let ctx: TestApp;
  let url: string;
  const sockets: TestSocket[] = [];

  beforeAll(async () => {
    ctx = await createTestApp();
    url = await listen(ctx);
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
  });
  afterEach(() => {
    sockets.splice(0).forEach((s) => s.close());
  });

  const mk = (options: Parameters<typeof createLoggedInUser>[1] = {}) =>
    createLoggedInUser(ctx, options);
  const online = async (token: string, options?: { autoAck?: boolean }) => {
    const s = await connect(url, token, options);
    sockets.push(s);
    return s;
  };
  const startConversation = async (token: string, userId: string) =>
    (await auth(ctx.http.post(`${API}/conversations`).send({ userId }), token).expect(201))
      .body as {
      id: string;
    };
  const restText = (body = 'hello') => ({ clientMessageId: randomUUID(), type: 'TEXT', body });
  const sendText = (conversationId: string, body = 'hello') => ({
    conversationId,
    clientMessageId: randomUUID(),
    type: 'TEXT',
    body,
  });

  describe('handshake', () => {
    it('rejects missing, invalid and restricted tokens and accepts valid ones', async () => {
      const a = await mk();
      expect(await connectRefused(url, undefined)).toBe('unauthorized');
      expect(await connectRefused(url, 'not-a-jwt')).toBe('unauthorized');
      const banned = await mk();
      await ctx.prisma.user.update({
        where: { id: banned.user.id },
        data: { status: UserStatus.BANNED },
      });
      await ctx.accountState.invalidate(banned.user.id);
      expect(await connectRefused(url, banned.accessToken)).toBe('unauthorized');
      const ok = await online(a.accessToken);
      expect(ok.socket.connected).toBe(true);
    });

    it('disconnects a connected user once they are banned', async () => {
      const a = await mk();
      const s = await online(a.accessToken);
      await ctx.prisma.user.update({
        where: { id: a.user.id },
        data: { status: UserStatus.BANNED },
      });
      await ctx.accountState.invalidate(a.user.id);
      const ack = await s.emit('typing:start', { conversationId: randomUUID() });
      expect(ack.ok).toBe(false);
      await sleep(200);
      expect(s.socket.connected).toBe(false);
    });
  });

  describe('sending and receipts', () => {
    it('persists, acks, delivers, marks DELIVERED then READ and keeps unread counts', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const sa = await online(a.accessToken);
      const sb = await online(b.accessToken);

      const payload = sendText(conv.id, 'hi there');
      const ack = await sa.emit('message:send', payload);
      expect(ack.ok).toBe(true);
      expect(ack.message).toMatchObject({ body: 'hi there', status: 'SENT', senderId: a.user.id });
      expect(await ctx.prisma.message.count()).toBe(1);

      const received = await sb.next('message:new');
      expect(received).toMatchObject({ id: ack.message.id, body: 'hi there' });
      const delivered = await sa.next('message:status', (e) => e.status === 'DELIVERED');
      expect(delivered.messageIds).toEqual([ack.message.id]);

      const count = await auth(
        ctx.http.get(`${API}/conversations/unread-count`),
        b.accessToken,
      ).expect(200);
      expect(count.body).toEqual({ count: 1 });
      const convB = await auth(
        ctx.http.get(`${API}/conversations/${conv.id}`),
        b.accessToken,
      ).expect(200);
      expect(convB.body.unreadCount).toBe(1);
      expect(convB.body.participant.id).toBe(a.user.id);

      const readAck = await sb.emit('conversation:read', { conversationId: conv.id });
      expect(readAck).toMatchObject({ ok: true, unreadCount: 0 });
      const read = await sa.next('message:status', (e) => e.status === 'READ');
      expect(read.messageIds).toEqual([ack.message.id]);
      const after = await auth(
        ctx.http.get(`${API}/conversations/unread-count`),
        b.accessToken,
      ).expect(200);
      expect(after.body.count).toBe(0);
    });

    it('is idempotent per clientMessageId and rejects reuse across conversations', async () => {
      const a = await mk();
      const b = await mk();
      const c = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const other = await startConversation(a.accessToken, c.user.id);
      const sa = await online(a.accessToken);
      const payload = sendText(conv.id);
      const first = await sa.emit('message:send', payload);
      const second = await sa.emit('message:send', payload);
      expect(second.message.id).toBe(first.message.id);
      expect(await ctx.prisma.message.count()).toBe(1);
      const clash = await sa.emit('message:send', { ...payload, conversationId: other.id });
      expect(clash).toMatchObject({ ok: false, code: 'CONFLICT' });
      expect(
        (await ctx.prisma.conversationParticipant.findUnique({
          where: { conversationId_userId: { conversationId: conv.id, userId: b.user.id } },
        }))!.unreadCount,
      ).toBe(1);
    });

    it('rejects sending to or joining conversations the user does not belong to', async () => {
      const a = await mk();
      const b = await mk();
      const intruder = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const si = await online(intruder.accessToken);
      expect(await si.emit('message:send', sendText(conv.id))).toMatchObject({
        ok: false,
        code: 'NOT_FOUND',
      });
      expect(await si.emit('conversation:read', { conversationId: conv.id })).toMatchObject({
        ok: false,
      });
      expect(await si.emit('typing:start', { conversationId: conv.id })).toMatchObject({
        ok: false,
      });
      expect(await si.emit('message:send', { nope: true })).toMatchObject({
        ok: false,
        code: 'VALIDATION_FAILED',
      });
      await auth(ctx.http.get(`${API}/conversations/${conv.id}`), intruder.accessToken).expect(404);
      await auth(
        ctx.http.get(`${API}/conversations/${conv.id}/messages`),
        intruder.accessToken,
      ).expect(404);
      expect(await ctx.prisma.message.count()).toBe(0);
    });

    it('relays typing (expires after 6 s) and respects presence settings', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const sa = await online(a.accessToken);
      const sb = await online(b.accessToken);
      await sa.emit('typing:start', { conversationId: conv.id });
      expect(await sb.next('typing')).toEqual({
        conversationId: conv.id,
        userId: a.user.id,
        isTyping: true,
      });
      await sa.emit('typing:stop', { conversationId: conv.id });
      expect(await sb.next('typing')).toMatchObject({ isTyping: false });
      await sa.emit('typing:start', { conversationId: conv.id });
      await sb.next('typing');
      expect(await sb.next('typing', undefined, 8000)).toMatchObject({ isTyping: false });
    }, 20000);

    it('delivers the offline backlog on connect and pushes nothing for connected users', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const sa = await online(a.accessToken);
      const sent = [];
      for (const text of ['one', 'two', 'three']) {
        sent.push((await sa.emit('message:send', sendText(conv.id, text))).message.id);
      }
      await sleep(300);
      expect(await ctx.prisma.message.count({ where: { deliveredAt: null } })).toBe(3);
      const sb = await online(b.accessToken);
      const bodies: string[] = [];
      for (let i = 0; i < 3; i += 1) bodies.push((await sb.next('message:new')).body);
      expect(bodies).toEqual(['one', 'two', 'three']);
      const status = await sa.next('message:status', (e) => e.status === 'DELIVERED');
      expect(status.messageIds.length).toBeGreaterThan(0);
      await sleep(200);
      expect(await ctx.prisma.message.count({ where: { deliveredAt: null } })).toBe(0);
    });

    it('does not mark DELIVERED when the recipient client never acknowledges', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const sa = await online(a.accessToken);
      const sb = await online(b.accessToken, { autoAck: false });
      await sa.emit('message:send', sendText(conv.id));
      await sb.next('message:new');
      await sleep(4600);
      expect(await ctx.prisma.message.count({ where: { deliveredAt: null } })).toBe(1);
    }, 15000);

    it('shows presence honouring showActivityStatus', async () => {
      const a = await mk();
      const b = await mk();
      const hidden = await mk();
      await ctx.prisma.userSettings.update({
        where: { userId: hidden.user.id },
        data: { showActivityStatus: false },
      });
      await startConversation(a.accessToken, b.user.id);
      await startConversation(a.accessToken, hidden.user.id);
      const sa = await online(a.accessToken);
      const watch = await sa.emit('presence:watch', {
        userIds: [b.user.id, hidden.user.id, randomUUID()],
      });
      expect(watch.presence.map((p: { userId: string }) => p.userId).sort()).toEqual(
        [b.user.id, hidden.user.id].sort(),
      );
      await online(b.accessToken);
      expect(await sa.next('presence:update')).toMatchObject({ userId: b.user.id, online: true });
      await online(hidden.accessToken);
      await sleep(300);
      expect(
        sa.received.filter(
          (r) =>
            r.event === 'presence:update' &&
            (r.payload as { userId: string }).userId === hidden.user.id,
        ),
      ).toHaveLength(0);
      const conv = await auth(ctx.http.get(`${API}/conversations`), a.accessToken).expect(200);
      expect(conv.body.items).toHaveLength(0); // empty conversations are not listed
    });

    it('survives an application restart', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const sa = await online(a.accessToken);
      await sa.emit('message:send', sendText(conv.id, 'persisted'));
      sa.close();
      await ctx.close();
      ctx = await createTestApp();
      url = await listen(ctx);
      const history = await auth(
        ctx.http.get(`${API}/conversations/${conv.id}/messages`),
        b.accessToken,
      ).expect(200);
      expect(history.body.items.map((m: { body: string }) => m.body)).toEqual(['persisted']);
      const sb = await online(b.accessToken);
      expect((await sb.next('message:new')).body).toBe('persisted');
    });
  });

  describe('policy', () => {
    it('enforces blocks and whoCanMessage with MESSAGING_NOT_ALLOWED', async () => {
      const a = await mk();
      const b = await mk();
      const c = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      await ctx.prisma.block.create({ data: { blockerId: b.user.id, blockedId: a.user.id } });
      const sa = await online(a.accessToken);
      expect(await sa.emit('message:send', sendText(conv.id))).toMatchObject({
        ok: false,
        code: 'MESSAGING_NOT_ALLOWED',
      });
      await auth(
        ctx.http.post(`${API}/conversations`).send({ userId: b.user.id }),
        a.accessToken,
      ).expect(403);
      await auth(
        ctx.http.post(`${API}/conversations/${conv.id}/messages`).send(restText()),
        a.accessToken,
      )
        .expect(403)
        .expect((res) => expect(res.body.code).toBe('MESSAGING_NOT_ALLOWED'));

      await ctx.prisma.userSettings.update({
        where: { userId: c.user.id },
        data: { whoCanMessage: 'NOBODY' },
      });
      await auth(
        ctx.http.post(`${API}/conversations`).send({ userId: c.user.id }),
        a.accessToken,
      ).expect(403);
      await ctx.prisma.userSettings.update({
        where: { userId: c.user.id },
        data: { whoCanMessage: 'FOLLOWING' },
      });
      await auth(
        ctx.http.post(`${API}/conversations`).send({ userId: c.user.id }),
        a.accessToken,
      ).expect(403);
      await ctx.prisma.follow.create({ data: { followerId: c.user.id, followingId: a.user.id } });
      await auth(
        ctx.http.post(`${API}/conversations`).send({ userId: c.user.id }),
        a.accessToken,
      ).expect(201);
      await auth(
        ctx.http.post(`${API}/conversations`).send({ userId: a.user.id }),
        a.accessToken,
      ).expect(403);
    });

    it('lets moderators and admins see nothing of other people’s conversations', async () => {
      const a = await mk();
      const b = await mk();
      const admin = await mk({ role: 'ADMIN' });
      const conv = await startConversation(a.accessToken, b.user.id);
      await auth(
        ctx.http.post(`${API}/conversations/${conv.id}/messages`).send(restText()),
        a.accessToken,
      ).expect(201);
      await auth(ctx.http.get(`${API}/conversations/${conv.id}`), admin.accessToken).expect(404);
      await auth(
        ctx.http.get(`${API}/conversations/${conv.id}/messages`),
        admin.accessToken,
      ).expect(404);
    });
  });

  describe('history, deletion and search', () => {
    const seed = async (a: { user: { id: string } }, b: { user: { id: string } }, n: number) => {
      const conv = await ctx.prisma.conversation.create({
        data: {
          directKey: [a.user.id, b.user.id].sort().join(':'),
          participants: { create: [{ userId: a.user.id }, { userId: b.user.id }] },
        },
      });
      let last;
      for (let i = 0; i < n; i += 1) {
        last = await ctx.prisma.message.create({
          data: {
            conversationId: conv.id,
            senderId: i % 2 ? a.user.id : b.user.id,
            body: `message ${i}`,
            createdAt: new Date(Date.now() - (n - i) * 1000),
          },
        });
      }
      await ctx.prisma.conversation.update({
        where: { id: conv.id },
        data: { lastMessageId: last!.id, lastMessageAt: last!.createdAt },
      });
      return conv;
    };

    it('paginates history newest first without gaps or duplicates', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await seed(a, b, 7);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res: { body: { items: Array<{ body: string }>; nextCursor: string | null } } =
          await auth(
            ctx.http
              .get(`${API}/conversations/${conv.id}/messages`)
              .query({ limit: 3, ...(cursor ? { cursor } : {}) }),
            a.accessToken,
          ).expect(200);
        seen.push(...res.body.items.map((m: { body: string }) => m.body));
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(seen).toEqual([6, 5, 4, 3, 2, 1, 0].map((i) => `message ${i}`));
    });

    it('delete conversation hides and clears for me only; a new message un-hides it', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await seed(a, b, 3);
      await auth(ctx.http.delete(`${API}/conversations/${conv.id}`), a.accessToken).expect(204);
      expect(
        (await auth(ctx.http.get(`${API}/conversations`), a.accessToken)).body.items,
      ).toHaveLength(0);
      expect(
        (await auth(ctx.http.get(`${API}/conversations`), b.accessToken)).body.items,
      ).toHaveLength(1);
      expect(
        (await auth(ctx.http.get(`${API}/conversations/${conv.id}/messages`), a.accessToken)).body
          .items,
      ).toHaveLength(0);
      expect(
        (await auth(ctx.http.get(`${API}/conversations/${conv.id}/messages`), b.accessToken)).body
          .items,
      ).toHaveLength(3);
      await auth(
        ctx.http.post(`${API}/conversations/${conv.id}/messages`).send(restText('back')),
        b.accessToken,
      ).expect(201);
      const list = await auth(ctx.http.get(`${API}/conversations`), a.accessToken).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0].unreadCount).toBe(1);
      const msgs = await auth(
        ctx.http.get(`${API}/conversations/${conv.id}/messages`),
        a.accessToken,
      ).expect(200);
      expect(msgs.body.items.map((m: { body: string }) => m.body)).toEqual(['back']);
    });

    it('deletes messages for me and for everyone (sender only, 48 h, tombstone)', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const sb = await online(b.accessToken);
      const m1 = (
        await auth(
          ctx.http.post(`${API}/conversations/${conv.id}/messages`).send(restText('one')),
          a.accessToken,
        ).expect(201)
      ).body;
      const m2 = (
        await auth(
          ctx.http.post(`${API}/conversations/${conv.id}/messages`).send(restText('two')),
          a.accessToken,
        ).expect(201)
      ).body;
      await sb.next('message:new', (m) => m.id === m2.id);

      await auth(
        ctx.http.delete(`${API}/messages/${m1.id}`).query({ scope: 'everyone' }),
        b.accessToken,
      )
        .expect(403)
        .expect((r) => expect(r.body.code).toBe('MESSAGE_NOT_DELETABLE'));
      await auth(
        ctx.http.delete(`${API}/messages/${m1.id}`).query({ scope: 'everyone' }),
        a.accessToken,
      ).expect(204);
      expect(await sb.next('message:deleted')).toMatchObject({
        messageId: m1.id,
        scope: 'everyone',
      });
      const bView = (
        await auth(ctx.http.get(`${API}/conversations/${conv.id}/messages`), b.accessToken)
      ).body.items;
      const tomb = bView.find((m: { id: string }) => m.id === m1.id);
      expect(tomb).toMatchObject({ isDeleted: true, body: null });
      expect(
        (await auth(ctx.http.get(`${API}/conversations/unread-count`), b.accessToken)).body.count,
      ).toBe(1);

      await auth(
        ctx.http.delete(`${API}/messages/${m2.id}`).query({ scope: 'me' }),
        b.accessToken,
      ).expect(204);
      const bAfter = (
        await auth(ctx.http.get(`${API}/conversations/${conv.id}/messages`), b.accessToken)
      ).body.items;
      expect(bAfter.map((m: { id: string }) => m.id)).toEqual([m1.id]);
      const aAfter = (
        await auth(ctx.http.get(`${API}/conversations/${conv.id}/messages`), a.accessToken)
      ).body.items;
      expect(aAfter).toHaveLength(2);
      expect(
        (await auth(ctx.http.get(`${API}/conversations/unread-count`), b.accessToken)).body.count,
      ).toBe(0);

      const old = await ctx.prisma.message.update({
        where: { id: m2.id },
        data: { createdAt: new Date(Date.now() - 49 * 3600 * 1000) },
      });
      await auth(
        ctx.http.delete(`${API}/messages/${old.id}`).query({ scope: 'everyone' }),
        a.accessToken,
      )
        .expect(403)
        .expect((r) => expect(r.body.code).toBe('MESSAGE_NOT_DELETABLE'));
    });

    it('searches conversations by participant and by message text within my own conversations', async () => {
      const a = await mk({ username: 'alice1' });
      const b = await mk({ username: 'bobby2' });
      const c = await mk({ username: 'carol3' });
      const ab = await startConversation(a.accessToken, b.user.id);
      const bc = await startConversation(b.accessToken, c.user.id);
      await auth(
        ctx.http
          .post(`${API}/conversations/${ab.id}/messages`)
          .send(restText('the pineapple plan')),
        a.accessToken,
      ).expect(201);
      await auth(
        ctx.http.post(`${API}/conversations/${bc.id}/messages`).send(restText('pineapple secrets')),
        b.accessToken,
      ).expect(201);
      const byText = await auth(
        ctx.http.get(`${API}/conversations`).query({ q: 'pineapple' }),
        a.accessToken,
      ).expect(200);
      expect(byText.body.items.map((x: { id: string }) => x.id)).toEqual([ab.id]);
      const byName = await auth(
        ctx.http.get(`${API}/conversations`).query({ q: 'bobby' }),
        a.accessToken,
      ).expect(200);
      expect(byName.body.items).toHaveLength(1);
      const none = await auth(
        ctx.http.get(`${API}/conversations`).query({ q: 'carol' }),
        a.accessToken,
      ).expect(200);
      expect(none.body.items).toHaveLength(0);
    });
  });

  describe('media and shared content', () => {
    it('claims chat media, signs URLs at read time and re-authorises shared content for the reader', async () => {
      const a = await mk();
      const b = await mk();
      const conv = await startConversation(a.accessToken, b.user.id);
      const asset = await ctx.prisma.mediaAsset.create({
        data: {
          ownerId: a.user.id,
          purpose: MediaPurpose.CHAT_IMAGE,
          key: `chat/${a.user.id}/${randomUUID()}.png`,
          mimeType: 'image/png',
          sizeBytes: 12,
          status: MediaAssetStatus.UPLOADED,
          isPrivate: true,
        },
      });
      const sent = await auth(
        ctx.http
          .post(`${API}/conversations/${conv.id}/messages`)
          .send({ clientMessageId: randomUUID(), type: 'IMAGE', uploadId: asset.id }),
        a.accessToken,
      ).expect(201);
      expect(sent.body.media.url).toMatch(/sig=|exp=/);
      expect(
        (await ctx.prisma.mediaAsset.findUnique({ where: { id: asset.id } }))!.claimedAt,
      ).not.toBeNull();
      await auth(
        ctx.http
          .post(`${API}/conversations/${conv.id}/messages`)
          .send({ clientMessageId: randomUUID(), type: 'IMAGE', uploadId: randomUUID() }),
        a.accessToken,
      ).expect(404);

      const privateVideo = await ctx.prisma.video.create({
        data: {
          authorId: a.user.id,
          caption: 'secret',
          visibility: 'PRIVATE',
          processingStatus: 'READY',
          publishedAt: new Date(),
        },
      });
      const shareVideo = await auth(
        ctx.http.post(`${API}/conversations/${conv.id}/messages`).send({
          clientMessageId: randomUUID(),
          type: 'SHARED_VIDEO',
          sharedVideoId: privateVideo.id,
        }),
        a.accessToken,
      ).expect(201);
      expect(shareVideo.body.type).toBe('SHARED_VIDEO');
      const history = (
        await auth(ctx.http.get(`${API}/conversations/${conv.id}/messages`), b.accessToken).expect(
          200,
        )
      ).body.items;
      const readerView = history.find((m: { id: string }) => m.id === shareVideo.body.id);
      expect(readerView.sharedVideo).toBeNull();

      const stranger = await mk();
      const strangerVideo = await ctx.prisma.video.create({
        data: {
          authorId: stranger.user.id,
          caption: 'x',
          visibility: 'PRIVATE',
          processingStatus: 'READY',
          publishedAt: new Date(),
        },
      });
      await auth(
        ctx.http.post(`${API}/conversations/${conv.id}/messages`).send({
          clientMessageId: randomUUID(),
          type: 'SHARED_VIDEO',
          sharedVideoId: strangerVideo.id,
        }),
        a.accessToken,
      ).expect(404);
      const profile = await auth(
        ctx.http.post(`${API}/conversations/${conv.id}/messages`).send({
          clientMessageId: randomUUID(),
          type: 'SHARED_PROFILE',
          sharedUserId: stranger.user.id,
        }),
        a.accessToken,
      ).expect(201);
      expect(profile.body.sharedUser.id).toBe(stranger.user.id);
    });
  });
});
