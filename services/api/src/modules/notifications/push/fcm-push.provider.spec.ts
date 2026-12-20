import { FcmPushProvider, type FcmMessagingClient } from './fcm-push.provider';

type SendArg = Parameters<FcmMessagingClient['sendEachForMulticast']>[0];

function fakeClient(failures: Record<string, string> = {}) {
  const calls: SendArg[] = [];
  const client: FcmMessagingClient = {
    sendEachForMulticast: (message) => {
      calls.push(message);
      const responses = message.tokens.map((token) =>
        failures[token] ? { success: false, error: { code: failures[token] } } : { success: true },
      );
      const failureCount = responses.filter((r) => !r.success).length;
      return Promise.resolve({
        successCount: responses.length - failureCount,
        failureCount,
        responses,
      });
    },
  };
  return { client, calls };
}

describe('FcmPushProvider (fake messaging client – no real FCM call is made)', () => {
  it('sends a multicast and reports only permanently invalid tokens', async () => {
    const { client, calls } = fakeClient({
      dead: 'messaging/registration-token-not-registered',
      malformed: 'messaging/invalid-registration-token',
      flaky: 'messaging/internal-error',
    });
    const provider = new FcmPushProvider(() => Promise.resolve(client));
    const result = await provider.send(['ok', 'dead', 'flaky', 'malformed'], {
      title: 'NOVA',
      body: 'Ada liked your video',
      data: { entityId: '1' },
    });
    expect(result).toEqual({
      successCount: 1,
      failureCount: 3,
      invalidTokens: ['dead', 'malformed'],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      notification: { title: 'NOVA', body: 'Ada liked your video' },
      data: { entityId: '1' },
    });
  });

  it('splits batches above the FCM multicast limit and builds the client once', async () => {
    const { client, calls } = fakeClient();
    const factory = jest.fn(() => Promise.resolve(client));
    const provider = new FcmPushProvider(factory);
    const tokens = Array.from({ length: 1001 }, (_, i) => `t${i}`);
    const result = await provider.send(tokens, { title: 't', body: 'b' });
    await provider.send(['x'], { title: 't', body: 'b' });
    expect(calls.map((c) => c.tokens.length)).toEqual([500, 500, 1, 1]);
    expect(result.successCount).toBe(1001);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('does nothing without tokens and retries client creation after a failure', async () => {
    const { client } = fakeClient();
    const factory = jest
      .fn<Promise<FcmMessagingClient>, []>()
      .mockRejectedValueOnce(new Error('bad credentials'))
      .mockResolvedValue(client);
    const provider = new FcmPushProvider(factory);
    expect(await provider.send([], { title: 't', body: 'b' })).toEqual({
      successCount: 0,
      failureCount: 0,
      invalidTokens: [],
    });
    expect(factory).not.toHaveBeenCalled();
    await expect(provider.send(['a'], { title: 't', body: 'b' })).rejects.toThrow(
      'bad credentials',
    );
    await expect(provider.send(['a'], { title: 't', body: 'b' })).resolves.toMatchObject({
      successCount: 1,
    });
  });
});
