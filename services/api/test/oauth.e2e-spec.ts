import { ErrorCode } from '@nova/shared-contracts';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import { timeStep, totpAt } from '../src/common/crypto';
import { AppConfigService } from '../src/config';
import { OidcTokenVerifier } from '../src/modules/auth/oauth/oidc-token.verifier';
import { UserStatus } from '../src/generated/prisma/client';
import {
  auth,
  createLoggedInUser,
  createUser,
  DEFAULT_PASSWORD,
  expectFactorsCleared,
  login,
  seedLegacyFactors,
} from './helpers/factories';
import { mailToken, waitForMail } from './helpers/mail';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';
const AUDIENCE = 'e2e-google-client';

type PrivateKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

/** The real verification logic against a local key set instead of the provider's JWKS endpoint. */
class LocalOidcVerifier extends OidcTokenVerifier {
  constructor(
    config: AppConfigService,
    private readonly keys: JWTVerifyGetKey,
  ) {
    super(config);
  }
  protected override async keysFor(): Promise<JWTVerifyGetKey> {
    return this.keys;
  }
}

describe('Social sign-in with OpenID Connect (e2e)', () => {
  let ctx: TestApp;
  let privateKey: PrivateKey;
  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'e2e', alg: 'RS256', use: 'sig' };
    ctx = await createTestApp({
      env: { OAUTH_GOOGLE_CLIENT_IDS: AUDIENCE },
      customize: (builder) =>
        builder.overrideProvider(OidcTokenVerifier).useFactory({
          factory: (config: AppConfigService) =>
            new LocalOidcVerifier(config, createLocalJWKSet({ keys: [jwk] })),
          inject: [AppConfigService],
        }),
    });
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  const idToken = (
    claims: Record<string, unknown> = {},
    options: { audience?: string; issuer?: string; key?: PrivateKey } = {},
  ) =>
    new SignJWT({ email: 'ada@example.com', email_verified: true, name: 'Ada Lovelace', ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e' })
      .setSubject(typeof claims.sub === 'string' ? claims.sub : 'google-sub-ada')
      .setIssuer(options.issuer ?? 'https://accounts.google.com')
      .setAudience(options.audience ?? AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(options.key ?? privateKey);
  const google = (body: Record<string, unknown>) =>
    ctx.http.post(`${API}/auth/oauth/google`).send(body);

  it('lists only the configured providers (public endpoint)', async () => {
    const res = await ctx.http.get(`${API}/auth/oauth/providers`).expect(200);
    expect(res.body).toEqual({ providers: ['google'] });
  });

  it('creates a verified, passwordless account on first sign-in and signs the same user in afterwards', async () => {
    const first = await google({ idToken: await idToken(), deviceName: 'Pixel' }).expect(200);
    expect(first.body.tokens.accessToken).toBeTruthy();
    expect(first.body.user).toMatchObject({
      email: 'ada@example.com',
      emailVerified: true,
      status: 'ACTIVE',
      role: 'USER',
      mfaEnabled: false,
    });
    expect(first.body.user.profile.displayName).toBe('Ada Lovelace');
    const row = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: first.body.user.id },
      include: { oauthIdentities: true },
    });
    expect(row.oauthIdentities).toHaveLength(1);
    expect(row.oauthIdentities[0]).toMatchObject({ provider: 'google', subject: 'google-sub-ada' });
    // the placeholder is not a password: nothing can sign in with it
    expect(row.passwordHash.startsWith('!unusable:')).toBe(true);
    await ctx.http
      .post(`${API}/auth/login`)
      .send({ identifier: 'ada@example.com', password: row.passwordHash })
      .expect(401);
    await ctx.http
      .post(`${API}/auth/login`)
      .send({ identifier: 'ada@example.com', password: DEFAULT_PASSWORD })
      .expect(401);

    const again = await google({ idToken: await idToken() }).expect(200);
    expect(again.body.user.id).toBe(first.body.user.id);
    expect(await ctx.prisma.user.count()).toBe(1);
    await auth(ctx.http.get(`${API}/me`), again.body.tokens.accessToken).expect(200);
  });

  it('keeps the identity bound to the provider subject, not to the e-mail address', async () => {
    const first = await google({ idToken: await idToken({ sub: 'sub-1' }) }).expect(200);
    // the address changes at the provider; the account is still found through (provider, sub)
    const renamed = await google({
      idToken: await idToken({ sub: 'sub-1', email: 'new-address@example.com' }),
    }).expect(200);
    expect(renamed.body.user.id).toBe(first.body.user.id);
    expect(renamed.body.user.email).toBe('ada@example.com');
  });

  describe('account linking', () => {
    it('links to an existing account whose own e-mail is verified', async () => {
      const existing = await createUser(ctx, { email: 'ada@example.com' });
      const res = await google({ idToken: await idToken() }).expect(200);
      expect(res.body.user.id).toBe(existing.user.id);
      expect(await ctx.prisma.oAuthIdentity.count({ where: { userId: existing.user.id } })).toBe(1);
      // the password still works: linking does not replace it
      await login(ctx, 'ada@example.com', existing.password);
    });

    it('PRE-HIJACKING: an unverified local account is neutralised before it is linked', async () => {
      // an attacker registered the victim\'s address (never verified) and knows the password
      const attacker = await createUser(ctx, {
        email: 'ada@example.com',
        emailVerified: false,
        password: 'Attacker-pass-1',
      });
      const attackerSession = await login(ctx, 'ada@example.com', 'Attacker-pass-1');
      await auth(ctx.http.get(`${API}/me`), attackerSession.accessToken).expect(200);
      await auth(ctx.http.post(`${API}/me/email/change`), attackerSession.accessToken)
        .send({ newEmail: 'other@example.com', password: attacker.password })
        .expect(202);
      const oldLink = await mailToken(ctx, 'email-change', 'other@example.com');
      await seedLegacyFactors(ctx, attacker.user.id);

      // the real owner signs in with Google
      const res = await google({ idToken: await idToken() }).expect(200);
      expect(res.body.user.id).toBe(attacker.user.id);
      expect(res.body.user.emailVerified).toBe(true);
      await expectFactorsCleared(ctx, attacker.user.id);
      await ctx.http.post(`${API}/me/email/confirm`).send({ token: oldLink }).expect(400);

      // everything the attacker had stops working
      await ctx.http
        .post(`${API}/auth/login`)
        .send({ identifier: 'ada@example.com', password: 'Attacker-pass-1' })
        .expect(401);
      await auth(ctx.http.get(`${API}/me`), attackerSession.accessToken).expect(401);
      await ctx.http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: attackerSession.refreshToken })
        .expect(401);
    });

    it('neutralises an unverified registration that wins the OAuth create race', async () => {
      const registrant = await createLoggedInUser(ctx, {
        email: 'ada@example.com',
        emailVerified: false,
      });
      await seedLegacyFactors(ctx, registrant.user.id);
      // Only the first lookup misses. The real INSERT hits the unique constraint, then re-reads the row.
      const lookup = jest.spyOn(ctx.prisma.user, 'findUnique').mockResolvedValueOnce(null);
      const insert = jest.spyOn(ctx.prisma.user, 'create');
      try {
        const res = await google({ idToken: await idToken() }).expect(200);
        expect(insert).toHaveBeenCalledTimes(1);
        expect(res.body.user).toMatchObject({
          id: registrant.user.id,
          emailVerified: true,
          mfaEnabled: false,
        });
      } finally {
        lookup.mockRestore();
        insert.mockRestore();
      }
      await expectFactorsCleared(ctx, registrant.user.id);
      await auth(ctx.http.get(`${API}/me`), registrant.accessToken).expect(401);
      await ctx.http
        .post(`${API}/auth/login`)
        .send({ identifier: registrant.user.email, password: registrant.password })
        .expect(401);
      expect(await ctx.prisma.oAuthIdentity.count({ where: { userId: registrant.user.id } })).toBe(
        1,
      );
    });

    it('refuses to create or link an account when the provider does not vouch for the address', async () => {
      const unverified = await google({ idToken: await idToken({ email_verified: false }) }).expect(
        400,
      );
      expect(unverified.body.code).toBe(ErrorCode.OAUTH_TOKEN_INVALID);
      const noEmail = await google({
        idToken: await idToken({ email: undefined, email_verified: undefined }),
      }).expect(400);
      expect(noEmail.body.code).toBe(ErrorCode.OAUTH_TOKEN_INVALID);
      expect(await ctx.prisma.user.count()).toBe(0);

      await createUser(ctx, { email: 'ada@example.com' });
      await google({ idToken: await idToken({ email_verified: false }) }).expect(400);
      expect(await ctx.prisma.oAuthIdentity.count()).toBe(0);
    });

    it('never signs in or revives deleted accounts', async () => {
      await createUser(ctx, { email: 'ada@example.com', status: UserStatus.DELETED });
      const res = await google({ idToken: await idToken() }).expect(401);
      expect(res.body.code).toBe(ErrorCode.OAUTH_TOKEN_INVALID);
    });
  });

  describe('token validation', () => {
    it.each([
      ['wrong audience', () => idToken({}, { audience: 'someone-elses-app' })],
      ['wrong issuer', () => idToken({}, { issuer: 'https://evil.example' })],
      [
        'unknown signing key',
        async () => idToken({}, { key: (await generateKeyPair('RS256')).privateKey }),
      ],
    ])('rejects a token with %s (and creates nothing)', async (_name, make) => {
      const res = await google({ idToken: await make() }).expect(401);
      expect(res.body.code).toBe(ErrorCode.OAUTH_TOKEN_INVALID);
      expect(await ctx.prisma.user.count()).toBe(0);
      expect(
        await ctx.prisma.auditLog.count({ where: { action: 'auth.oauth_failed' } }),
      ).toBeGreaterThan(0);
    });

    it('rejects garbage, unsigned tokens and missing fields', async () => {
      await google({ idToken: 'garbage' }).expect(401);
      await google({
        idToken: `${Buffer.from('{"alg":"none"}').toString('base64url')}.e30.`,
      }).expect(401);
      await google({}).expect(400);
    });

    it('enforces the nonce when the client sends one', async () => {
      await google({ idToken: await idToken({ nonce: 'abc' }), nonce: 'abc' }).expect(200);
      await google({ idToken: await idToken({ nonce: 'abc' }), nonce: 'different' }).expect(401);
      await google({ idToken: await idToken(), nonce: 'abc' }).expect(401);
    });

    it('unknown providers are 404, providers without client ids are disabled', async () => {
      await ctx.http.post(`${API}/auth/oauth/facebook`).send({ idToken: 'x' }).expect(404);
      const apple = await ctx.http
        .post(`${API}/auth/oauth/apple`)
        .send({ idToken: 'x' })
        .expect(404);
      expect(apple.body.code).toBe(ErrorCode.FEATURE_DISABLED);
    });
  });

  describe('multi-factor', () => {
    it('social sign-in of an account with MFA still needs the second factor', async () => {
      const first = await google({ idToken: await idToken() }).expect(200);
      const access = first.body.tokens.accessToken as string;
      const setup = await auth(ctx.http.post(`${API}/auth/mfa/setup`), access).expect(200);
      await auth(ctx.http.post(`${API}/auth/mfa/enable`), access)
        .send({ code: totpAt(setup.body.secret, timeStep(Date.now())) })
        .expect(200);

      const missing = await google({ idToken: await idToken() }).expect(401);
      expect(missing.body.code).toBe(ErrorCode.MFA_REQUIRED);
      const wrong = await google({ idToken: await idToken(), mfaCode: '000000' }).expect(401);
      expect(wrong.body.code).toBe(ErrorCode.MFA_INVALID);
      const step = timeStep(Date.now()) + 1;
      await google({ idToken: await idToken(), mfaCode: totpAt(setup.body.secret, step) }).expect(
        200,
      );
    });
  });

  describe('accounts without a password', () => {
    it.each(['email/change', 'delete'])(
      'rejects session-only %s without sending a link or scheduling deletion',
      async (path) => {
        const res = await google({ idToken: await idToken() }).expect(200);
        const token = res.body.tokens.accessToken as string;
        await auth(ctx.http.post(`${API}/me/${path}`), token)
          .send(path === 'delete' ? {} : { newEmail: 'ada2@example.com' })
          .expect(403);
        expect(ctx.outbox.find({ to: 'ada2@example.com' })).toHaveLength(0);
        await auth(ctx.http.get(`${API}/me`), token).expect(200);
      },
    );

    it('uses a single-use current-inbox code for each action and still confirms the new address', async () => {
      const res = await google({ idToken: await idToken() }).expect(200);
      const token = res.body.tokens.accessToken as string;
      const request = (action: string) =>
        auth(ctx.http.post(`${API}/me/reauth/email-code`), token).send({ action });
      const change = (emailCode: string) =>
        auth(ctx.http.post(`${API}/me/email/change`), token).send({
          newEmail: 'ada2@example.com',
          emailCode,
        });
      await request('email-change').expect(202);
      await request('email-change').expect(429);
      const mail = await waitForMail(ctx, 'reauth-code', 'ada@example.com');
      const code = mail.meta.variables.code!;
      expect(code).toMatch(/^\d{6}$/);
      expect(mail.text).toContain(code);
      await auth(ctx.http.post(`${API}/me/delete`), token)
        .send({ emailCode: code })
        .expect(403);
      await change(code === '000000' ? '111111' : '000000').expect(403);
      const attempts = await Promise.all([change(code), change(code)]);
      expect(attempts.map((r) => r.status).sort()).toEqual([202, 403]);
      expect(ctx.outbox.find({ template: 'email-change', to: 'ada2@example.com' })).toHaveLength(1);
      await request('delete-account').expect(202);
      const deletion = await waitForMail(ctx, 'reauth-code', 'ada@example.com', 2);
      const del = await auth(ctx.http.post(`${API}/me/delete`), token)
        .send({ emailCode: deletion.meta.variables.code })
        .expect(202);
      expect(del.body.deletionScheduledAt).toBeDefined();
    });

    it('exhausts the email code after five failed attempts without resetting the resend cooldown', async () => {
      const res = await google({ idToken: await idToken() }).expect(200);
      const token = res.body.tokens.accessToken as string;
      const request = () =>
        auth(ctx.http.post(`${API}/me/reauth/email-code`), token).send({
          action: 'delete-account',
        });
      await request().expect(202);
      const mail = await waitForMail(ctx, 'reauth-code', 'ada@example.com');
      const code = mail.meta.variables.code!;
      const remove = (emailCode: string) =>
        auth(ctx.http.post(`${API}/me/delete`), token).send({ emailCode });
      for (let i = 0; i < 5; i++) await remove(code === '123456' ? '654321' : '123456').expect(403);
      await remove(code).expect(403);
      await request().expect(429);
    });

    it('allows restricted accounts to request only a deletion code', async () => {
      const res = await google({ idToken: await idToken() }).expect(200);
      const id = res.body.user.id as string;
      await ctx.prisma.user.update({ where: { id }, data: { status: UserStatus.RESTRICTED } });
      await ctx.accountState.invalidate(id);
      const request = (action: string) =>
        auth(ctx.http.post(`${API}/me/reauth/email-code`), res.body.tokens.accessToken).send({
          action,
        });
      await request('email-change').expect(403);
      await request('delete-account').expect(202);
      expect(ctx.outbox.find({ template: 'reauth-code' })).toHaveLength(1);
    });

    it('with MFA enabled they must present a code to delete the account', async () => {
      const res = await google({ idToken: await idToken() }).expect(200);
      const token = res.body.tokens.accessToken as string;
      const setup = await auth(ctx.http.post(`${API}/auth/mfa/setup`), token).expect(200);
      await auth(ctx.http.post(`${API}/auth/mfa/enable`), token)
        .send({ code: totpAt(setup.body.secret, timeStep(Date.now())) })
        .expect(200);
      const denied = await auth(ctx.http.post(`${API}/me/delete`), token)
        .send({})
        .expect(401);
      expect(denied.body.code).toBe(ErrorCode.MFA_REQUIRED);
      await auth(ctx.http.post(`${API}/me/delete`), token)
        .send({ mfaCode: totpAt(setup.body.secret, timeStep(Date.now()) + 1) })
        .expect(202);
    });

    it('accounts with a password still must send it', async () => {
      const me = await createLoggedInUser(ctx);
      await auth(ctx.http.post(`${API}/me/delete`), me.accessToken)
        .send({})
        .expect(400);
      await auth(ctx.http.post(`${API}/me/delete`), me.accessToken)
        .send({ password: DEFAULT_PASSWORD })
        .expect(202);
    });
  });
});
