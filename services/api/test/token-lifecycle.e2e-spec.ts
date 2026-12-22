import { JwtService } from '@nestjs/jwt';
import { ErrorCode } from '@nova/shared-contracts';
import { keyIdOf } from '../src/common/auth';
import { MetricsService } from '../src/common/metrics/metrics.service';
import { auth, createLoggedInUser, createUser, DEFAULT_PASSWORD, login } from './helpers/factories';
import { waitForMail } from './helpers/mail';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';
const ACTIVE_SECRET = process.env.JWT_ACCESS_SECRET!;
const ROTATED_SECRET = 'rotated-signing-secret-0123456789-abcdef';

describe('Token lifecycle and session security (e2e)', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  const me = (token: string) => auth(ctx.http.get(`${API}/me`), token);

  describe('access tokens', () => {
    const mint = (sub: string, sid: string, expiresIn: number, secret = ACTIVE_SECRET) =>
      new JwtService().sign(
        { role: 'USER', sid },
        {
          subject: sub,
          secret,
          algorithm: 'HS256',
          keyid: keyIdOf(secret),
          issuer: 'nova-api',
          audience: 'nova-clients',
          expiresIn,
        },
      );

    it('are short-lived, bound to a session and carry the signing key id', async () => {
      const user = await createLoggedInUser(ctx);
      const res = await ctx.http
        .post(`${API}/auth/login`)
        .send({ identifier: user.user.email, password: DEFAULT_PASSWORD })
        .expect(200);
      expect(res.body.tokens.expiresIn).toBe(900);
      const [header, payload] = (res.body.tokens.accessToken as string)
        .split('.')
        .slice(0, 2)
        .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()));
      expect(header).toMatchObject({ alg: 'HS256', kid: keyIdOf(ACTIVE_SECRET) });
      expect(payload.exp - payload.iat).toBe(900);
      expect(payload).toMatchObject({ iss: 'nova-api', aud: 'nova-clients', sub: user.user.id });
      // access tokens never contain the e-mail address or other personal data
      expect(JSON.stringify(payload)).not.toContain(user.user.email);
    });

    it('an expired token is TOKEN_EXPIRED (so clients refresh) while the refresh token keeps working', async () => {
      const user = await createLoggedInUser(ctx);
      const session = (
        await ctx.prisma.refreshToken.findFirstOrThrow({ where: { userId: user.user.id } })
      ).familyId;
      const expired = mint(user.user.id, session, -30);
      const res = await me(expired).expect(401);
      expect(res.body.code).toBe(ErrorCode.TOKEN_EXPIRED);
      const refreshed = await ctx.http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: user.refreshToken })
        .expect(200);
      await me(refreshed.body.accessToken).expect(200);
    });

    it('a still-valid token of a revoked session is refused immediately (server-side session tracking)', async () => {
      const user = await createLoggedInUser(ctx);
      await me(user.accessToken).expect(200);
      await auth(ctx.http.post(`${API}/auth/logout`), user.accessToken)
        .send({ refreshToken: user.refreshToken })
        .expect(204);
      const res = await me(user.accessToken).expect(401);
      expect(res.body.code).toBe(ErrorCode.UNAUTHORIZED);
      await ctx.http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: user.refreshToken })
        .expect(401);
    });

    it('a token of a deleted account is refused', async () => {
      const user = await createLoggedInUser(ctx);
      await ctx.prisma.user.update({ where: { id: user.user.id }, data: { status: 'DELETED' } });
      await ctx.accountState.invalidate(user.user.id);
      await me(user.accessToken).expect(401);
    });
  });

  describe('signing-key rotation', () => {
    it('tokens signed with the retired key work while it is listed as previous, and stop when it is removed', async () => {
      const user = await createLoggedInUser(ctx); // signed with ACTIVE_SECRET
      const rotating = await createTestApp({
        env: { JWT_ACCESS_SECRET: ROTATED_SECRET, JWT_ACCESS_SECRET_PREVIOUS: ACTIVE_SECRET },
      });
      const rotated = await createTestApp({ env: { JWT_ACCESS_SECRET: ROTATED_SECRET } });
      try {
        await auth(rotating.http.get(`${API}/me`), user.accessToken).expect(200);
        await auth(rotated.http.get(`${API}/me`), user.accessToken).expect(401);

        // new tokens are signed with the new key and verify on both
        const refreshed = await rotating.http
          .post(`${API}/auth/refresh`)
          .send({ refreshToken: user.refreshToken })
          .expect(200);
        const header = JSON.parse(
          Buffer.from(
            (refreshed.body.accessToken as string).split('.')[0]!,
            'base64url',
          ).toString(),
        );
        expect(header.kid).toBe(keyIdOf(ROTATED_SECRET));
        await auth(rotated.http.get(`${API}/me`), refreshed.body.accessToken).expect(200);
        // the old deployment (previous key only) rejects tokens signed with the new key
        await auth(ctx.http.get(`${API}/me`), refreshed.body.accessToken).expect(401);
      } finally {
        await rotating.close();
        await rotated.close();
      }
    });
  });

  describe('sessions and devices', () => {
    it('lists only the own sessions, marks the current one and revokes a single device', async () => {
      const user = await createLoggedInUser(ctx);
      const phone = await login(ctx, user.user.email);
      const list = (await auth(ctx.http.get(`${API}/auth/sessions`), user.accessToken).expect(200))
        .body as Array<{ id: string; isCurrent: boolean }>;
      expect(list).toHaveLength(2);
      expect(list.filter((s) => s.isCurrent)).toHaveLength(1);

      const other = await createLoggedInUser(ctx);
      const theirs = (
        await auth(ctx.http.get(`${API}/auth/sessions`), other.accessToken).expect(200)
      ).body as Array<{ id: string }>;
      // IDOR: another user's session id is indistinguishable from an unknown one
      await auth(ctx.http.delete(`${API}/auth/sessions/${theirs[0]!.id}`), user.accessToken).expect(
        404,
      );
      await me(other.accessToken).expect(200);

      const phoneSession = list.find((s) => !s.isCurrent)!;
      await auth(
        ctx.http.delete(`${API}/auth/sessions/${phoneSession.id}`),
        user.accessToken,
      ).expect(204);
      await me(phone.accessToken).expect(401);
      await ctx.http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: phone.refreshToken })
        .expect(401);
      await me(user.accessToken).expect(200);
    });

    it('logout-all signs out every device at once', async () => {
      const user = await createLoggedInUser(ctx);
      const second = await login(ctx, user.user.email);
      const third = await login(ctx, user.user.email);
      await auth(ctx.http.post(`${API}/auth/logout-all`), user.accessToken).expect(204);
      for (const tokens of [user, second, third]) {
        await me(tokens.accessToken).expect(401);
        await ctx.http
          .post(`${API}/auth/refresh`)
          .send({ refreshToken: tokens.refreshToken })
          .expect(401);
      }
    });

    it('refresh-token reuse kills the whole session, including its access token, and is reported', async () => {
      const user = await createLoggedInUser(ctx);
      const rotated = await ctx.http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: user.refreshToken })
        .expect(200);
      await me(rotated.body.accessToken).expect(200);
      // an attacker (or a buggy client) replays the old token
      const replay = await ctx.http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: user.refreshToken })
        .expect(401);
      expect(replay.body.code).toBe(ErrorCode.REFRESH_TOKEN_REUSED);
      await me(rotated.body.accessToken).expect(401);
      await ctx.http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: rotated.body.refreshToken })
        .expect(401);
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: 'auth.refresh_token_reuse', actorId: user.user.id },
        }),
      ).toBe(1);
      const metrics = await ctx.get<MetricsService>(MetricsService).render();
      expect(metrics).toContain('nova_security_events_total{event="REFRESH_REUSE"} 1');
    });

    it('stores refresh tokens only as hashes and never returns them from the session list', async () => {
      const user = await createLoggedInUser(ctx);
      const rows = await ctx.prisma.refreshToken.findMany({ where: { userId: user.user.id } });
      expect(JSON.stringify(rows)).not.toContain(user.refreshToken);
      expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      const list = await auth(ctx.http.get(`${API}/auth/sessions`), user.accessToken).expect(200);
      expect(JSON.stringify(list.body)).not.toContain(user.refreshToken);
      expect(JSON.stringify(list.body)).not.toContain('tokenHash');
    });

    it('credentials and account responses are never cacheable', async () => {
      const user = await createLoggedInUser(ctx);
      const loginRes = await ctx.http
        .post(`${API}/auth/login`)
        .send({ identifier: user.user.email, password: DEFAULT_PASSWORD })
        .expect(200);
      expect(loginRes.headers['cache-control']).toBe('no-store');
      expect((await me(user.accessToken).expect(200)).headers['cache-control']).toBe('no-store');
      expect(
        (await auth(ctx.http.get(`${API}/auth/sessions`), user.accessToken).expect(200)).headers[
          'cache-control'
        ],
      ).toBe('no-store');
    });
  });

  describe('account recovery', () => {
    it('a password change or reset signs out the other devices and tells the owner by e-mail', async () => {
      const user = await createLoggedInUser(ctx, { email: 'ada@example.com' });
      const other = await login(ctx, 'ada@example.com');
      await auth(ctx.http.post(`${API}/auth/change-password`), user.accessToken)
        .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'Another-pass-9' })
        .expect(204);
      await me(other.accessToken).expect(401);
      await me(user.accessToken).expect(200);
      const mail = await waitForMail(ctx, 'security-alert', 'ada@example.com');
      expect(mail.meta.variables.variant).toBe('password-changed');
      expect(JSON.stringify(mail.meta.variables)).not.toContain('Another-pass-9');
    });

    it('forgot-password answers identically for known and unknown addresses (no enumeration)', async () => {
      await createUser(ctx, { email: 'known@example.com' });
      const known = await ctx.http
        .post(`${API}/auth/forgot-password`)
        .send({ email: 'known@example.com' });
      const unknown = await ctx.http
        .post(`${API}/auth/forgot-password`)
        .send({ email: 'unknown@example.com' });
      expect([known.status, unknown.status]).toEqual([202, 202]);
      expect(known.body).toEqual(unknown.body);
    });

    it('sign-in failures are identical for unknown accounts and wrong passwords', async () => {
      await createUser(ctx, { email: 'known@example.com' });
      const wrong = await ctx.http
        .post(`${API}/auth/login`)
        .send({ identifier: 'known@example.com', password: 'Wrong-password-1' });
      const unknown = await ctx.http
        .post(`${API}/auth/login`)
        .send({ identifier: 'nobody@example.com', password: 'Wrong-password-1' });
      expect([wrong.status, unknown.status]).toEqual([401, 401]);
      expect(wrong.body.code).toBe(unknown.body.code);
      expect(wrong.body.message).toBe(unknown.body.message);
    });
  });

  describe('suspicious sign-ins', () => {
    let proxied: TestApp;
    beforeAll(async () => {
      proxied = await createTestApp({ env: { TRUST_PROXY: 'true' } });
    });
    afterAll(() => proxied.close());
    beforeEach(() => resetDb(proxied));

    const signIn = (ip: string, userAgent: string) =>
      proxied.http
        .post(`${API}/auth/login`)
        .set('X-Forwarded-For', ip)
        .set('User-Agent', userAgent)
        .send({
          identifier: 'ada@example.com',
          password: DEFAULT_PASSWORD,
          deviceName: 'Test device',
        })
        .expect(200);

    it('flags a device the account has never used, e-mails the owner and counts the event; known devices stay quiet', async () => {
      await createUser(proxied, { email: 'ada@example.com' });
      await signIn('203.0.113.10', 'NovaApp/1.0 (Pixel)');
      expect(proxied.outbox.find({ template: 'security-alert' })).toHaveLength(0); // first sign-in is never flagged

      await signIn('203.0.113.99', 'NovaApp/1.0 (Pixel)'); // same app, new network: not suspicious
      await signIn('203.0.113.10', 'Mozilla/5.0 (Other)'); // same network, new browser: not suspicious
      expect(proxied.outbox.find({ template: 'security-alert' })).toHaveLength(0);

      await signIn('198.51.100.7', 'curl/8.0');
      const mail = await waitForMail(proxied, 'security-alert', 'ada@example.com');
      expect(mail.meta.variables).toMatchObject({
        variant: 'new-login',
        ip: '198.51.100.7',
        device: 'Test device',
      });
      expect(
        await proxied.prisma.auditLog.count({ where: { action: 'auth.suspicious_login' } }),
      ).toBe(1);
      const metrics = await proxied.get<MetricsService>(MetricsService).render();
      expect(metrics).toContain('nova_security_events_total{event="LOGIN_SUSPICIOUS"} 1');
    });

    it('can be switched off per deployment', async () => {
      const quiet = await createTestApp({
        env: { TRUST_PROXY: 'true', SECURITY_NEW_DEVICE_ALERTS: 'false' },
      });
      try {
        await resetDb(quiet);
        await createUser(quiet, { email: 'ada@example.com' });
        const send = (ip: string, ua: string) =>
          quiet.http
            .post(`${API}/auth/login`)
            .set('X-Forwarded-For', ip)
            .set('User-Agent', ua)
            .send({ identifier: 'ada@example.com', password: DEFAULT_PASSWORD })
            .expect(200);
        await send('203.0.113.10', 'A');
        await send('198.51.100.7', 'B');
        expect(quiet.outbox.find({ template: 'security-alert' })).toHaveLength(0);
        expect(
          await quiet.prisma.auditLog.count({ where: { action: 'auth.suspicious_login' } }),
        ).toBe(1);
      } finally {
        await quiet.close();
      }
    });
  });

  describe('brute force and credential stuffing', () => {
    it('locks one identifier after repeated failures and audits it', async () => {
      await createUser(ctx, { email: 'ada@example.com' });
      for (let i = 0; i < 5; i += 1) {
        await ctx.http
          .post(`${API}/auth/login`)
          .send({ identifier: 'ada@example.com', password: 'Wrong-password-1' })
          .expect(401);
      }
      const locked = await ctx.http
        .post(`${API}/auth/login`)
        .send({ identifier: 'ada@example.com', password: DEFAULT_PASSWORD })
        .expect(429);
      expect(locked.headers['retry-after']).toBeDefined();
      expect(await ctx.prisma.auditLog.count({ where: { action: 'auth.login_locked_out' } })).toBe(
        1,
      );
      expect(await ctx.prisma.auditLog.count({ where: { action: 'auth.login_failed' } })).toBe(5);
    });

    it('rate-limits credential stuffing across many identifiers from one address', async () => {
      const strict = await createTestApp({
        env: { THROTTLE_AUTH_LIMIT: '5', THROTTLE_AUTH_TTL_SECONDS: '60' },
      });
      try {
        await resetDb(strict);
        const statuses: number[] = [];
        for (let i = 0; i < 8; i += 1) {
          const res = await strict.http
            .post(`${API}/auth/login`)
            .send({ identifier: `victim${i}@example.com`, password: 'Guess-1234' });
          statuses.push(res.status);
        }
        expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
        expect(statuses.slice(5)).toEqual([429, 429, 429]);
      } finally {
        await strict.close();
      }
    });
  });
});
