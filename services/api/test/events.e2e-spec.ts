import { randomUUID } from 'node:crypto';
import { createLoggedInUser } from './helpers/factories';
import { as, createVideo } from './helpers/b4';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

async function waitFor<T>(probe: () => Promise<T | null>, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('behavioural events and negative feedback', () => {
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

  it('ingests client events idempotently, binds the token user and rejects server-only types', async () => {
    const viewer = await createLoggedInUser(ctx);
    const author = await createLoggedInUser(ctx);
    const video = await createVideo(ctx, author.user.id);
    const eventId = randomUUID();
    const event = {
      eventId,
      type: 'video_view_start',
      schemaVersion: 1,
      occurredAt: new Date().toISOString(),
      sessionId: 'sess-1',
      videoId: video.id,
      userId: author.user.id,
      properties: { startupMs: 350, email: 'leak@example.com' },
    };
    const body = {
      platform: 'android',
      appVersion: '1.0.0',
      events: [event, { ...event, eventId: randomUUID(), type: 'like_created' }],
    };

    const res = await as(ctx, viewer).post('/events', body).expect(202);
    expect(res.body).toEqual({ accepted: 1, rejected: 1 });
    await as(ctx, viewer)
      .post('/events', { ...body, events: [event] })
      .expect(202);

    const stored = await waitFor(() =>
      ctx.prisma.analyticsEvent.findUnique({ where: { id: eventId } }),
    );
    expect(stored.userId).toBe(viewer.user.id);
    expect(stored.properties).toEqual({ startupMs: 350 });
    expect(await ctx.prisma.analyticsEvent.count({ where: { type: 'video_view_start' } })).toBe(1);

    await ctx.http
      .post('/api/v1/events')
      .send({ platform: 'web', events: [{ ...event, eventId: randomUUID() }] })
      .expect(202);
    await ctx.http
      .post('/api/v1/events')
      .send({ platform: 'tv', events: [event] })
      .expect(400);
    await ctx.http.post('/api/v1/events').send({ platform: 'web', events: [] }).expect(400);
  });

  it('caps the request body far below the global limit, yet takes a full batch', async () => {
    const full = Array.from({ length: 50 }, () => ({
      eventId: randomUUID(),
      type: 'playback_error',
      schemaVersion: 1,
      occurredAt: new Date().toISOString(),
      sessionId: 's'.repeat(64),
      videoId: randomUUID(),
      properties: {
        surface: 'x'.repeat(64),
        networkType: 'x'.repeat(64),
        position: 1e9,
        code: 'x'.repeat(64),
        rendition: 'x'.repeat(64),
        startupMs: 1e9,
        fatal: true,
      },
    }));
    const res = await ctx.http
      .post('/api/v1/events')
      .send({ platform: 'android', appVersion: 'x'.repeat(32), events: full })
      .expect(202);
    expect(res.body).toEqual({ accepted: 50, rejected: 0 });

    const oversized = 'x'.repeat(70 * 1024);
    const json = await ctx.http
      .post('/api/v1/events')
      .send({ platform: 'web', events: [{ padding: oversized }] })
      .expect(413);
    expect(json.body.code).toBe('PAYLOAD_TOO_LARGE');
    await ctx.http
      .post('/API/V1/Events/')
      .type('form')
      .send(`platform=web&events=${oversized}`)
      .expect(413);
    // Percent-encoding does not reach the route under a path the cap would miss.
    await ctx.http
      .post('/api/v1/%65vents')
      .send({ platform: 'web', events: [{}] })
      .expect(404);
    // Other routes keep the global limit: this one reaches validation.
    await ctx.http
      .post('/api/v1/auth/login')
      .send({ identifier: 'a@example.test', password: oversized })
      .expect(400);
  });

  it('records server-side engagement events after the write commits', async () => {
    const viewer = await createLoggedInUser(ctx);
    const author = await createLoggedInUser(ctx);
    const video = await createVideo(ctx, author.user.id);
    await as(ctx, viewer).post(`/videos/${video.id}/like`).expect(200);
    const like = await waitFor(() =>
      ctx.prisma.analyticsEvent.findFirst({ where: { type: 'like_created', videoId: video.id } }),
    );
    expect(like).toMatchObject({ userId: viewer.user.id, platform: 'server' });
  });

  it('hides "not interested" videos from the feed immediately and can be undone', async () => {
    const viewer = await createLoggedInUser(ctx);
    const author = await createLoggedInUser(ctx);
    const hidden = await createVideo(ctx, author.user.id);
    const kept = await createVideo(ctx, author.user.id);
    const feedIds = async () =>
      (await as(ctx, viewer).get('/feed/for-you?limit=20').expect(200)).body.items.map(
        (v: { id: string }) => v.id,
      );
    expect(await feedIds()).toEqual(expect.arrayContaining([hidden.id, kept.id]));

    await as(ctx, viewer).post(`/videos/${hidden.id}/not-interested`).expect(200);
    await as(ctx, viewer).post(`/videos/${hidden.id}/not-interested`).expect(200);
    expect(await ctx.prisma.videoFeedback.count({ where: { userId: viewer.user.id } })).toBe(1);
    const after = await feedIds();
    expect(after).toContain(kept.id);
    expect(after).not.toContain(hidden.id);

    await as(ctx, author).post(`/videos/${kept.id}/not-interested`).expect(400);

    await as(ctx, viewer).delete(`/videos/${hidden.id}/not-interested`).expect(200);
    expect(await ctx.prisma.videoFeedback.count({ where: { userId: viewer.user.id } })).toBe(0);
  });
});
