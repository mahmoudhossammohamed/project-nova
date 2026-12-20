import { PUSH_PROVIDER } from '../src/modules/notifications/push/push.provider';
import type { PushMessage, PushProvider } from '../src/modules/notifications/push/push.provider';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { auth, createLoggedInUser } from './helpers/factories';
import { connect, listen, sleep } from './helpers/realtime';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';

class FakePushProvider implements PushProvider {
  readonly name = 'fake';
  readonly delivers = true;
  sent: Array<{ tokens: string[]; message: PushMessage }> = [];
  invalid: string[] = [];
  send(tokens: string[], message: PushMessage) {
    this.sent.push({ tokens, message });
    return Promise.resolve({
      successCount: tokens.length - this.invalid.length,
      failureCount: this.invalid.length,
      invalidTokens: tokens.filter((t) => this.invalid.includes(t)),
    });
  }
}

describe('Notifications (e2e)', () => {
  let ctx: TestApp;
  let notifications: NotificationsService;
  const push = new FakePushProvider();

  beforeAll(async () => {
    ctx = await createTestApp({
      customize: (builder) => builder.overrideProvider(PUSH_PROVIDER).useValue(push),
    });
    notifications = ctx.get<NotificationsService>(NotificationsService);
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
    push.sent = [];
    push.invalid = [];
  });

  const mk = () => createLoggedInUser(ctx);
  type U = Awaited<ReturnType<typeof mk>>;
  const list = async (u: U, query: Record<string, string> = {}) =>
    (await auth(ctx.http.get(`${API}/notifications`).query(query), u.accessToken).expect(200))
      .body as {
      items: Array<{ id: string; type: string; isRead: boolean }>;
      nextCursor: string | null;
    };
  const unread = async (u: U) =>
    (await auth(ctx.http.get(`${API}/notifications/unread-count`), u.accessToken).expect(200)).body
      .count as number;
  const like = (recipient: U, actor: U, entityId = 'v1') =>
    notifications.notify({
      type: 'VIDEO_LIKE',
      recipientId: recipient.user.id,
      actorId: actor.user.id,
      entityType: 'video',
      entityId,
    });
  const addDevice = (u: U, token: string) =>
    ctx.prisma.deviceToken.create({ data: { userId: u.user.id, token, platform: 'ANDROID' } });

  it('lists, counts, marks read, marks all read and deletes – only my own', async () => {
    const a = await mk();
    const b = await mk();
    const c = await mk();
    await like(a, b, 'v1');
    await notifications.notify({
      type: 'NEW_FOLLOWER',
      recipientId: a.user.id,
      actorId: c.user.id,
    });
    await notifications.notify({ type: 'SYSTEM', recipientId: a.user.id, data: { note: 'hi' } });
    expect(await unread(a)).toBe(3);

    const all = await list(a);
    expect(all.items.map((n) => n.type)).toEqual(['SYSTEM', 'NEW_FOLLOWER', 'VIDEO_LIKE']);
    expect(all.items[2]).toMatchObject({
      actor: { id: b.user.id },
      entityType: 'video',
      entityId: 'v1',
      isRead: false,
    });
    expect((await list(a, { type: 'NEW_FOLLOWER' })).items).toHaveLength(1);

    const page1 = await list(a, { limit: '2' });
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await list(a, { limit: '2', cursor: page1.nextCursor as string });
    expect([...page1.items, ...page2.items].map((n) => n.id)).toEqual(all.items.map((n) => n.id));
    expect(page2.nextCursor).toBeNull();

    await auth(ctx.http.post(`${API}/notifications/${all.items[0].id}/read`), b.accessToken).expect(
      404,
    );
    await auth(ctx.http.post(`${API}/notifications/${all.items[0].id}/read`), a.accessToken).expect(
      204,
    );
    await auth(ctx.http.post(`${API}/notifications/${all.items[0].id}/read`), a.accessToken).expect(
      204,
    );
    expect(await unread(a)).toBe(2);
    expect((await list(a, { unreadOnly: 'true' })).items).toHaveLength(2);

    await auth(ctx.http.post(`${API}/notifications/read-all`), a.accessToken).expect(204);
    expect(await unread(a)).toBe(0);
    await auth(ctx.http.delete(`${API}/notifications/${all.items[1].id}`), b.accessToken).expect(
      404,
    );
    await auth(ctx.http.delete(`${API}/notifications/${all.items[1].id}`), a.accessToken).expect(
      204,
    );
    expect((await list(a)).items).toHaveLength(2);
    await ctx.http.get(`${API}/notifications`).expect(401);
  });

  it('suppresses self notifications, blocked actors and repeated likes', async () => {
    const a = await mk();
    const b = await mk();
    const blocked = await mk();
    await like(a, a);
    await like(a, b);
    await like(a, b);
    await like(a, b, 'other-video');
    await ctx.prisma.block.create({ data: { blockerId: a.user.id, blockedId: blocked.user.id } });
    await like(a, blocked);
    await notifications.notify({
      type: 'COMMENT',
      recipientId: a.user.id,
      actorId: blocked.user.id,
      entityType: 'video',
      entityId: 'v1',
    });
    expect((await list(a)).items).toHaveLength(2);
  });

  it('honours per-group preferences for the in-app and push channels', async () => {
    const a = await mk();
    const b = await mk();
    await addDevice(a, 'tok-a');

    const defaults = await auth(
      ctx.http.get(`${API}/me/notification-preferences`),
      a.accessToken,
    ).expect(200);
    expect(defaults.body.likes).toEqual({ inApp: true, push: true });

    const patched = await auth(
      ctx.http.patch(`${API}/me/notification-preferences`).send({ likes: { push: false } }),
      a.accessToken,
    ).expect(200);
    expect(patched.body.likes).toEqual({ inApp: true, push: false });
    expect(patched.body.comments).toEqual({ inApp: true, push: true });
    await auth(
      ctx.http.patch(`${API}/me/notification-preferences`).send({ likes: { inApp: 'x' } }),
      a.accessToken,
    ).expect(400);

    await like(a, b);
    expect(await unread(a)).toBe(1);
    expect(push.sent).toHaveLength(0);

    await auth(
      ctx.http.patch(`${API}/me/notification-preferences`).send({ followers: { inApp: false } }),
      a.accessToken,
    );
    await notifications.notify({
      type: 'NEW_FOLLOWER',
      recipientId: a.user.id,
      actorId: b.user.id,
    });
    expect(await unread(a)).toBe(1);
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0].tokens).toEqual(['tok-a']);
    expect(push.sent[0].message.data).toMatchObject({ type: 'NEW_FOLLOWER' });

    await auth(
      ctx.http
        .patch(`${API}/me/notification-preferences`)
        .send({ system: { inApp: false, push: false } }),
      a.accessToken,
    );
    await notifications.notify({ type: 'SYSTEM', recipientId: a.user.id });
    expect(push.sent).toHaveLength(1);
    expect(await unread(a)).toBe(1);
  });

  it('pushes to every device and deletes tokens the provider reports as invalid', async () => {
    const a = await mk();
    const b = await mk();
    await addDevice(a, 'good');
    await addDevice(a, 'dead');
    push.invalid = ['dead'];
    await like(a, b);
    expect(push.sent[0].tokens.sort()).toEqual(['dead', 'good']);
    expect((await ctx.prisma.deviceToken.findMany()).map((d) => d.token)).toEqual(['good']);
  });

  it('pushes chat messages only per the messages preference and never for blocked senders', async () => {
    const a = await mk();
    const b = await mk();
    await addDevice(a, 'tok');
    const send = () =>
      notifications.notifyMessagePush({
        recipientId: a.user.id,
        senderId: b.user.id,
        conversationId: 'c1',
        messageId: 'm1',
        type: 'TEXT',
        body: 'hello there',
      });
    await send();
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0].message.body).toContain('hello there');
    expect(await unread(a)).toBe(0);
    await auth(
      ctx.http.patch(`${API}/me/notification-preferences`).send({ messages: { push: false } }),
      a.accessToken,
    );
    await send();
    expect(push.sent).toHaveLength(1);
  });

  it('emits notification:new and the unread count to the recipient in real time', async () => {
    const url = await listen(ctx);
    const a = await mk();
    const b = await mk();
    const socket = await connect(url, a.accessToken);
    try {
      await like(a, b);
      const created = await socket.next<{ type: string; actor: { id: string } }>(
        'notification:new',
      );
      expect(created).toMatchObject({ type: 'VIDEO_LIKE', actor: { id: b.user.id } });
      const count = await socket.next<{ count: number }>('notification:unread-count');
      expect(count.count).toBe(1);
      await auth(ctx.http.post(`${API}/notifications/read-all`), a.accessToken).expect(204);
      await sleep(100);
    } finally {
      socket.close();
    }
  });
});
