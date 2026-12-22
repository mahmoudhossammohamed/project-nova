import { ErrorCode } from '@nova/shared-contracts';
import { SMS_TRANSPORT, SmsOutbox } from '../src/common/sms';
import { auth, createLoggedInUser, DEFAULT_PASSWORD } from './helpers/factories';
import { waitForMail } from './helpers/mail';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';
const PHONE = '+201001234567';

describe('Phone verification with one-time codes (e2e)', () => {
  let ctx: TestApp;
  let sms: SmsOutbox;
  beforeAll(async () => {
    ctx = await createTestApp({
      env: {
        PHONE_OTP_RESEND_SECONDS: '10',
        PHONE_OTP_MAX_SENDS_PER_HOUR: '4',
        PHONE_OTP_MAX_ATTEMPTS: '3',
      },
    });
    sms = ctx.get(SmsOutbox);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    sms.clear();
  });

  const request = (token: string, phone = PHONE) =>
    auth(ctx.http.post(`${API}/auth/phone/request`), token).send({ phone });
  const verify = (token: string, code: string) =>
    auth(ctx.http.post(`${API}/auth/phone/verify`), token).send({ code });
  /** Moves the resend cooldown out of the way (tests do not sleep). */
  const skipCooldown = (userId: string) =>
    ctx.prisma.phoneVerification.updateMany({
      where: { userId },
      data: { lastSentAt: new Date(Date.now() - 60_000) },
    });

  it.each(['request', 'verify'])('requires verified email for %s', async (step) => {
    const me = await createLoggedInUser(ctx, { emailVerified: false });
    const call = step === 'request' ? request(me.accessToken) : verify(me.accessToken, '123456');
    const res = await call.expect(403);
    expect(res.body.code).toBe(ErrorCode.EMAIL_NOT_VERIFIED);
    expect(sms.all()).toHaveLength(0);
    expect(await ctx.prisma.phoneVerification.count()).toBe(0);
  });

  it('sends a code by SMS, verifies it, stores the number encrypted and shows it masked', async () => {
    const me = await createLoggedInUser(ctx, { email: 'ada@example.com' });
    const sent = await request(me.accessToken, '+20 100-123-4567').expect(202);
    expect(sent.body).toEqual({ expiresInSeconds: 600, resendAfterSeconds: 10 });
    expect(sms.all()).toHaveLength(1);
    expect(sms.latest()!.to).toBe(PHONE);
    const code = sms.latestCode(PHONE)!;
    expect(code).toMatch(/^\d{6}$/);

    // the code itself is never stored, only a keyed hash
    const pending = await ctx.prisma.phoneVerification.findFirstOrThrow({
      where: { userId: me.user.id },
    });
    expect(pending.codeHash).not.toContain(code);
    expect(pending.phoneEncrypted.startsWith('enc1:')).toBe(true);
    expect(pending.phoneEncrypted).not.toContain('1234567');

    await verify(me.accessToken, code).expect(204);
    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } });
    expect(row.phoneVerifiedAt).not.toBeNull();
    expect(row.phoneEncrypted!.startsWith('enc1:')).toBe(true);
    expect(JSON.stringify(row)).not.toContain('1234567');
    expect(row.phoneHash).toMatch(/^[0-9a-f]{64}$/);

    const profile = await auth(ctx.http.get(`${API}/me`), me.accessToken).expect(200);
    expect(profile.body.phoneVerified).toBe(true);
    expect(profile.body.phoneMasked).toBe('+20********67');
    expect(JSON.stringify(profile.body)).not.toContain(PHONE);

    const mail = await waitForMail(ctx, 'security-alert', 'ada@example.com');
    expect(mail.meta.variables.variant).toBe('phone-verified');
    expect(await ctx.prisma.auditLog.count({ where: { action: 'auth.phone_verified' } })).toBe(1);
    // verifying a phone does not touch the role or the status
    expect(row.role).toBe('USER');
  });

  it('a code works once and only for the newest request', async () => {
    const me = await createLoggedInUser(ctx);
    await request(me.accessToken).expect(202);
    const first = sms.latestCode()!;
    await skipCooldown(me.user.id);
    await request(me.accessToken).expect(202);
    const second = sms.latestCode()!;
    if (first !== second) {
      const stale = await verify(me.accessToken, first).expect(400);
      expect(stale.body.code).toBe(ErrorCode.OTP_INVALID);
    }
    await verify(me.accessToken, second).expect(204);
    const replay = await verify(me.accessToken, second).expect(400);
    expect(replay.body.code).toBe(ErrorCode.OTP_INVALID);
  });

  it('allows a limited number of attempts, then even the right code is refused', async () => {
    const me = await createLoggedInUser(ctx);
    await request(me.accessToken).expect(202);
    const code = sms.latestCode()!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 3; i += 1) {
      const res = await verify(me.accessToken, wrong).expect(400);
      expect(res.body.code).toBe(ErrorCode.OTP_INVALID);
    }
    const locked = await verify(me.accessToken, code).expect(400);
    expect(locked.body.code).toBe(ErrorCode.OTP_INVALID);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'auth.phone_otp_failed' } })).toBe(3);
    expect(
      (await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } })).phoneVerifiedAt,
    ).toBeNull();
  });

  it('codes expire', async () => {
    const me = await createLoggedInUser(ctx);
    await request(me.accessToken).expect(202);
    const code = sms.latestCode()!;
    await ctx.prisma.phoneVerification.updateMany({
      where: { userId: me.user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await verify(me.accessToken, code).expect(400);
    expect(res.body.code).toBe(ErrorCode.OTP_EXPIRED);
  });

  it('throttles resends (cooldown) and caps the number of codes per hour', async () => {
    const me = await createLoggedInUser(ctx);
    await request(me.accessToken).expect(202);
    const cooldown = await request(me.accessToken).expect(429);
    expect(cooldown.headers['retry-after']).toBeDefined();
    for (let i = 0; i < 3; i += 1) {
      await skipCooldown(me.user.id);
      await request(me.accessToken).expect(202);
    }
    await skipCooldown(me.user.id);
    const capped = await request(me.accessToken).expect(429);
    expect(capped.body.code).toBe(ErrorCode.RATE_LIMITED);
    expect(sms.all()).toHaveLength(4);
  });

  it('does not reveal whether a number belongs to another account and never lets it be taken over', async () => {
    const owner = await createLoggedInUser(ctx);
    await request(owner.accessToken).expect(202);
    await verify(owner.accessToken, sms.latestCode()!).expect(204);
    sms.clear();

    const intruder = await createLoggedInUser(ctx);
    const res = await request(intruder.accessToken).expect(202);
    expect(res.body).toEqual({ expiresInSeconds: 600, resendAfterSeconds: 10 });
    expect(sms.all()).toHaveLength(0); // nothing is sent to the real owner's number
    for (const guess of ['000000', '123456', '654321']) {
      const attempt = await verify(intruder.accessToken, guess).expect(400);
      expect(attempt.body.code).toBe(ErrorCode.OTP_INVALID);
    }
    expect(
      (await ctx.prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).phoneVerifiedAt,
    ).not.toBeNull();
    expect(
      (await ctx.prisma.user.findUniqueOrThrow({ where: { id: intruder.user.id } }))
        .phoneVerifiedAt,
    ).toBeNull();
  });

  it('refuses malformed numbers and re-verifying your own verified number', async () => {
    const me = await createLoggedInUser(ctx);
    for (const phone of ['01001234567', 'not a number', '+12', '+1234567890123456']) {
      const res = await request(me.accessToken, phone).expect(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    }
    await request(me.accessToken).expect(202);
    await verify(me.accessToken, sms.latestCode()!).expect(204);
    const again = await request(me.accessToken).expect(409);
    expect(again.body.code).toBe(ErrorCode.PHONE_ALREADY_VERIFIED);
  });

  it('a new number replaces the old one only after it is verified', async () => {
    const me = await createLoggedInUser(ctx);
    await request(me.accessToken).expect(202);
    await verify(me.accessToken, sms.latestCode()!).expect(204);
    const before = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } });
    await skipCooldown(me.user.id);
    await request(me.accessToken, '+14155552671').expect(202);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } })).phoneHash).toBe(
      before.phoneHash,
    );
    await verify(me.accessToken, sms.latestCode('+14155552671')!).expect(204);
    expect(
      (await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } })).phoneHash,
    ).not.toBe(before.phoneHash);
  });

  it('removing the number needs the password', async () => {
    const me = await createLoggedInUser(ctx);
    await request(me.accessToken).expect(202);
    await verify(me.accessToken, sms.latestCode()!).expect(204);
    await auth(ctx.http.delete(`${API}/auth/phone`), me.accessToken)
      .send({})
      .expect(403);
    await auth(ctx.http.delete(`${API}/auth/phone`), me.accessToken)
      .send({ password: 'Wrong-password-1' })
      .expect(403);
    await auth(ctx.http.delete(`${API}/auth/phone`), me.accessToken)
      .send({ password: DEFAULT_PASSWORD })
      .expect(204);
    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } });
    expect([row.phoneEncrypted, row.phoneHash, row.phoneVerifiedAt]).toEqual([null, null, null]);
  });

  it('requires authentication', async () => {
    await ctx.http.post(`${API}/auth/phone/request`).send({ phone: PHONE }).expect(401);
    await ctx.http.post(`${API}/auth/phone/verify`).send({ code: '123456' }).expect(401);
    await ctx.http.delete(`${API}/auth/phone`).expect(401);
  });

  it('is switched off (404 FEATURE_DISABLED) when no SMS provider is configured', async () => {
    const off = await createTestApp({
      customize: (builder) => builder.overrideProvider(SMS_TRANSPORT).useValue(null),
    });
    try {
      await resetDb(off);
      const me = await createLoggedInUser(off);
      const res = await auth(off.http.post(`${API}/auth/phone/request`), me.accessToken)
        .send({ phone: PHONE })
        .expect(404);
      expect(res.body.code).toBe(ErrorCode.FEATURE_DISABLED);
    } finally {
      await off.close();
    }
  });
});
