import { once } from 'node:events';
import { auth, createLoggedInUser, login } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';

describe('Redis outage (e2e)', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));
  afterEach(() => startRedis());

  /** Drops the API's Redis connection without letting it reconnect. */
  async function stopRedis() {
    const closed = once(ctx.redis.client, 'end');
    ctx.redis.client.disconnect();
    await closed;
  }

  async function startRedis() {
    if (ctx.redis.client.status === 'end') await ctx.redis.client.connect();
  }

  const me = (token: string) => auth(ctx.http.get(`${API}/me`), token);

  it('keeps revoked sessions out while Redis is down and after it returns', async () => {
    const phone = await createLoggedInUser(ctx);
    const laptop = await login(ctx, phone.user.email);

    await stopRedis();
    await me(laptop.accessToken).expect(200);
    await auth(ctx.http.post(`${API}/auth/logout`), laptop.accessToken)
      .send({})
      .expect(204);
    await me(laptop.accessToken).expect(401);
    await me(phone.accessToken).expect(200);

    // The revocation marker never reached Redis.
    await startRedis();
    await me(laptop.accessToken).expect(401);
    await me(phone.accessToken).expect(200);
  });
});
