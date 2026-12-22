import { once } from 'node:events';
import { timeStep, totpAt } from '../src/common/crypto';
import { auth, createLoggedInUser, DEFAULT_PASSWORD, login } from './helpers/factories';
import { waitForMail } from './helpers/mail';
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

  const signIn = (identifier: string, extra: Record<string, unknown>) =>
    ctx.http.post(`${API}/auth/login`).send({ identifier, password: DEFAULT_PASSWORD, ...extra });
  const disableMfa = (token: string, mfaCode: string) =>
    auth(ctx.http.post(`${API}/auth/mfa/disable`), token).send({
      password: DEFAULT_PASSWORD,
      mfaCode,
    });
  const emailCode = (token: string) =>
    auth(ctx.http.post(`${API}/me/reauth/email-code`), token).send({ action: 'delete-account' });
  const deleteAccount = (token: string, code: string) =>
    auth(ctx.http.post(`${API}/me/delete`), token).send({ emailCode: code });

  /** A user with TOTP enabled and a code that has not been used yet. */
  async function userWithMfa() {
    const user = await createLoggedInUser(ctx);
    const setup = await auth(ctx.http.post(`${API}/auth/mfa/setup`), user.accessToken).expect(200);
    const secret = setup.body.secret as string;
    const step = timeStep(Date.now());
    await auth(ctx.http.post(`${API}/auth/mfa/enable`), user.accessToken)
      .send({ code: totpAt(secret, step) })
      .expect(200);
    return { ...user, nextCode: totpAt(secret, step + 1) };
  }

  /** A social sign-up without password or MFA, holding an e-mailed confirmation code. */
  async function passwordlessUserWithCode() {
    const user = await createLoggedInUser(ctx);
    await ctx.prisma.user.update({
      where: { id: user.user.id },
      data: { passwordHash: '!unusable:test' },
    });
    await emailCode(user.accessToken).expect(202);
    const mail = await waitForMail(ctx, 'reauth-code', user.user.email);
    return { ...user, code: mail.meta.variables.code as string };
  }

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

  it('refuses sign-in, MFA and e-mail code checks with 503 while Redis is down', async () => {
    const mfa = await userWithMfa();
    const social = await passwordlessUserWithCode();

    await stopRedis();
    await signIn(mfa.user.email, { mfaCode: mfa.nextCode }).expect(503);
    await disableMfa(mfa.accessToken, mfa.nextCode).expect(503);
    await emailCode(social.accessToken).expect(503);
    await deleteAccount(social.accessToken, social.code).expect(503);

    // Nothing was accepted or consumed: both codes still work afterwards.
    await startRedis();
    await disableMfa(mfa.accessToken, mfa.nextCode).expect(204);
    await deleteAccount(social.accessToken, social.code).expect(202);
  });

  it('refuses them while a full Redis serves reads but rejects writes', async () => {
    const mfa = await userWithMfa();
    const social = await passwordlessUserWithCode();
    const [, maxmemory] = (await ctx.redis.client.config('GET', 'maxmemory')) as string[];

    await ctx.redis.client.config('SET', 'maxmemory', '1');
    try {
      await signIn(mfa.user.email, { mfaCode: mfa.nextCode }).expect(503);
      await signIn(mfa.user.email, { password: 'Wrong-horse-1' }).expect(503);
      await disableMfa(mfa.accessToken, mfa.nextCode).expect(503);
      await deleteAccount(social.accessToken, '000000').expect(503);
      await deleteAccount(social.accessToken, social.code).expect(503);
    } finally {
      await ctx.redis.client.config('SET', 'maxmemory', maxmemory);
    }

    await disableMfa(mfa.accessToken, mfa.nextCode).expect(204);
    await deleteAccount(social.accessToken, social.code).expect(202);
  });
});
