import {
  normalizeClientEvent,
  sanitizeProperties,
  type NormalizeContext,
} from './event-normalizer';

const NOW = new Date('2026-06-01T12:00:00.000Z');
const ctx: NormalizeContext = {
  userId: '11111111-1111-4111-8111-111111111111',
  platform: 'android',
  appVersion: '1.2.3',
  now: NOW,
};
const VIDEO = '22222222-2222-4222-8222-222222222222';

function raw(overrides: Record<string, unknown> = {}) {
  return {
    eventId: '33333333-3333-4333-8333-333333333333',
    type: 'video_view_start',
    schemaVersion: 1,
    occurredAt: '2026-06-01T11:59:00.000Z',
    sessionId: 'session-1',
    videoId: VIDEO,
    properties: { startupMs: 420, rendition: '720p' },
    ...overrides,
  };
}

describe('normalizeClientEvent', () => {
  it('accepts a valid event and takes the user id from the context, not the payload', () => {
    const event = normalizeClientEvent(
      raw({ userId: '99999999-9999-4999-8999-999999999999' }),
      ctx,
    );
    expect(event).toMatchObject({
      type: 'video_view_start',
      userId: ctx.userId,
      videoId: VIDEO,
      platform: 'android',
      receivedAt: NOW.toISOString(),
      properties: { startupMs: 420, rendition: '720p' },
    });
  });

  it.each([
    ['server-only engagement types', { type: 'like_created' }],
    ['unknown types', { type: 'made_up' }],
    ['future schema versions', { schemaVersion: 99 }],
    ['malformed event ids', { eventId: 'not-a-uuid' }],
    ['a missing required video', { videoId: undefined }],
    ['timestamps without an offset', { occurredAt: '2026-06-01 11:59' }],
  ])('rejects %s', (_label, overrides) => {
    expect(normalizeClientEvent(raw(overrides), ctx)).toBeNull();
  });

  it('clamps occurredAt into the accepted window', () => {
    const past = normalizeClientEvent(raw({ occurredAt: '2020-01-01T00:00:00Z' }), ctx);
    const future = normalizeClientEvent(raw({ occurredAt: '2030-01-01T00:00:00Z' }), ctx);
    expect(past?.occurredAt).toBe(new Date(NOW.getTime() - 7 * 86_400_000).toISOString());
    expect(future?.occurredAt).toBe(new Date(NOW.getTime() + 5 * 60_000).toISOString());
  });

  it('never copies inherited names such as __proto__, even with null values', () => {
    const properties = sanitizeProperties(
      'video_view_start',
      JSON.parse('{"__proto__": null, "constructor": null, "toString": null, "startupMs": 5}'),
    );
    expect(Object.getPrototypeOf(properties)).toBe(Object.prototype);
    expect(Object.keys(properties)).toEqual(['startupMs']);
  });

  it('drops properties outside the allow-list and bounds values', () => {
    const event = normalizeClientEvent(
      raw({
        properties: {
          startupMs: 1e15,
          rendition: 'x'.repeat(200),
          fromCache: 'yes',
          email: 'someone@example.com',
          surface: 'for_you',
        },
      }),
      ctx,
    );
    expect(event?.properties).toEqual({
      startupMs: 1e10,
      rendition: 'x'.repeat(64),
      surface: 'for_you',
    });
  });
});
