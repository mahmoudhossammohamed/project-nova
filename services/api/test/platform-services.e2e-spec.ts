import { Injectable } from '@nestjs/common';
import { APP_SETTING_KEYS, JOBS, QUEUES } from '@nova/shared-contracts';
import type { Queue } from 'bullmq';
import { MaintenanceScheduler } from '../src/common/maintenance/maintenance.scheduler';
import { MaintenanceService } from '../src/common/maintenance/maintenance.service';
import {
  MaintenanceTask,
  type MaintenanceContext,
  type MaintenanceTaskHandler,
} from '../src/common/maintenance/maintenance.types';
import { MAIL_TRANSPORT, MailService, type MailTransport } from '../src/common/mail';
import { MAINTENANCE_SCHEDULES } from '../src/common/maintenance/maintenance.schedules';
import { QueuesService } from '../src/common/queues';
import { AppSettingsService } from '../src/common/settings';
import { createLoggedInUser, createUser, auth, DEFAULT_PASSWORD } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

describe('AppSettingsService and GET /config (e2e)', () => {
  let ctx: TestApp;
  let settings: AppSettingsService;

  beforeAll(async () => {
    ctx = await createTestApp();
    settings = ctx.get(AppSettingsService);
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  it('serves defaults while nothing is stored', async () => {
    expect(await settings.getBoolean(APP_SETTING_KEYS.STORIES_ENABLED)).toBe(true);
    expect(await settings.getBoolean(APP_SETTING_KEYS.VERIFICATION_ENABLED)).toBe(false);
    expect(await settings.getNumber(APP_SETTING_KEYS.MAX_VIDEO_SECONDS)).toBe(180);
    expect(await settings.getString(APP_SETTING_KEYS.MIN_APP_VERSION)).toBe('0.0.0');
  });

  it('persists writes, bumps updatedBy and shows them immediately (cache invalidation)', async () => {
    const { user } = await createUser(ctx);
    expect(await settings.getNumber(APP_SETTING_KEYS.MAX_VIDEO_SECONDS)).toBe(180); // primes the cache

    await expect(settings.set(APP_SETTING_KEYS.MAX_VIDEO_SECONDS, 90, user.id)).resolves.toBe(90);

    expect(await settings.getNumber(APP_SETTING_KEYS.MAX_VIDEO_SECONDS)).toBe(90);
    const row = await ctx.prisma.appSetting.findUniqueOrThrow({
      where: { key: APP_SETTING_KEYS.MAX_VIDEO_SECONDS },
    });
    expect(row).toMatchObject({ value: 90, updatedById: user.id });
    const config = (await ctx.http.get('/api/v1/config').expect(200)).body;
    expect(config.limits.maxVideoSeconds).toBe(90);
  });

  it('rejects invalid values (400) and unknown keys (404) without storing anything', async () => {
    await expect(settings.set(APP_SETTING_KEYS.MAX_VIDEO_SECONDS, 0, null)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(settings.set(APP_SETTING_KEYS.STORIES_ENABLED, 'yes', null)).rejects.toMatchObject(
      {
        code: 'VALIDATION_FAILED',
      },
    );
    await expect(settings.set('does.not.exist', true, null)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await ctx.prisma.appSetting.count()).toBe(0);
  });

  it('falls back to the default when a stored value has the wrong type', async () => {
    await ctx.prisma.appSetting.create({
      data: { key: APP_SETTING_KEYS.STORIES_ENABLED, value: 'definitely' },
    });
    await settings.invalidate();
    expect(await settings.getBoolean(APP_SETTING_KEYS.STORIES_ENABLED)).toBe(true);
  });

  it('is shared through Redis: a direct DB change is only picked up after invalidation', async () => {
    expect(await settings.getBoolean(APP_SETTING_KEYS.REGISTRATION_OPEN)).toBe(true);
    await ctx.prisma.appSetting.create({
      data: { key: APP_SETTING_KEYS.REGISTRATION_OPEN, value: false },
    });
    expect(await settings.getBoolean(APP_SETTING_KEYS.REGISTRATION_OPEN)).toBe(true);
    await settings.invalidate();
    expect(await settings.getBoolean(APP_SETTING_KEYS.REGISTRATION_OPEN)).toBe(false);
  });

  it('GET /config is public, never leaks secrets and mirrors the feature flags', async () => {
    await settings.set(APP_SETTING_KEYS.VERIFICATION_ENABLED, true, null);
    await settings.set(APP_SETTING_KEYS.REGISTRATION_OPEN, false, null);
    const res = await ctx.http.get('/api/v1/config').expect(200);
    expect(res.body.features).toEqual({ stories: true, verification: true, registration: false });
    const text = JSON.stringify(res.body);
    for (const secret of [
      ctx.config.jwt.accessSecret,
      ctx.config.internalApiToken,
      ctx.config.mediaSigningSecret,
      ctx.config.database.url,
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('Mail pipeline through BullMQ (e2e)', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({ env: { MAIL_QUEUE_ENABLED: 'true' } });
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  it('delivers registration mails asynchronously via the queue and drops the job (and its token)', async () => {
    await ctx.http
      .post('/api/v1/auth/register')
      .send({
        email: 'queued@example.test',
        username: 'queued_user',
        password: DEFAULT_PASSWORD,
        displayName: 'Queued',
      })
      .expect(201);

    const mail = await ctx.outbox.waitFor({ to: 'queued@example.test', template: 'verify-email' });
    expect(mail.meta.variables.token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(mail.meta.links[0]).toBe(
      `http://app.test/verify-email?token=${encodeURIComponent(mail.meta.variables.token as string)}`,
    );

    // removeOnComplete: the plain token must not linger in Redis once delivered.
    const queue = ctx.get<QueuesService>(QueuesService).queue(QUEUES.MAIL);
    await waitUntil(
      async () => (await queue.getJobCountByTypes('completed', 'waiting', 'active')) === 0,
    );
    expect(await queue.getJobs(['completed', 'failed', 'delayed', 'waiting'])).toEqual([]);
  });

  it('keeps registering users when the transport is down (send never throws)', async () => {
    const failing = await createTestApp({
      env: { MAIL_QUEUE_ENABLED: 'false' },
      customize: (builder) =>
        builder.overrideProvider(MAIL_TRANSPORT).useValue({
          name: 'broken',
          send: () => Promise.reject(new Error('smtp down')),
        } satisfies MailTransport),
    });
    try {
      await resetDb(failing);
      await expect(
        failing.get<MailService>(MailService).send('verify-email', 'x@example.test', 'en', {
          token: 't',
        }),
      ).resolves.toBe(false);
      await failing.http
        .post('/api/v1/auth/register')
        .send({
          email: 'still@example.test',
          username: 'still_ok',
          password: DEFAULT_PASSWORD,
          displayName: 'Still OK',
        })
        .expect(201);
    } finally {
      await failing.close();
    }
  });

  it('localises the mail to the recipient language', async () => {
    const { user } = await createUser(ctx, { email: 'ar@example.test' });
    await ctx.prisma.userSettings.update({ where: { userId: user.id }, data: { language: 'ar' } });
    await ctx.get<MailService>(MailService).send('account-deletion-cancelled', user.email, 'ar', {
      displayName: 'سارة',
    });
    const mail = await ctx.outbox.waitFor({ to: 'ar@example.test' });
    expect(mail.meta.locale).toBe('ar');
    expect(mail.html).toContain('dir="rtl"');
  });
});

describe('Throttling presets (e2e)', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({
      env: {
        TRUST_PROXY: '1',
        THROTTLE_LIMIT: '4',
        THROTTLE_TTL_SECONDS: '60',
        THROTTLE_AUTH_LIMIT: '3',
        THROTTLE_AUTH_TTL_SECONDS: '60',
        THROTTLE_SENSITIVE_LIMIT: '2',
        THROTTLE_SENSITIVE_TTL_SECONDS: '60',
        THROTTLE_EVENTS_LIMIT: '2',
        THROTTLE_EVENTS_TTL_SECONDS: '60',
      },
    });
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  const loginAttempt = (ip: string) =>
    ctx.http
      .post('/api/v1/auth/login')
      .set('x-forwarded-for', ip)
      .send({ identifier: 'nobody@example.test', password: DEFAULT_PASSWORD });
  const forgot = (ip: string) =>
    ctx.http
      .post('/api/v1/auth/forgot-password')
      .set('x-forwarded-for', ip)
      .send({ email: 'nobody@example.test' });

  it('limits public credential endpoints per client IP (auth preset) with Retry-After', async () => {
    for (let i = 0; i < 3; i++) await loginAttempt('203.0.113.10').expect(401);
    const limited = await loginAttempt('203.0.113.10').expect(429);
    expect(limited.body).toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited.body.requestId).toBeDefined();

    // Another client is unaffected.
    await loginAttempt('203.0.113.11').expect(401);
  });

  it('uses the stricter sensitive preset for public account-recovery routes', async () => {
    await forgot('203.0.113.20').expect(202);
    await forgot('203.0.113.20').expect(202);
    await forgot('203.0.113.20').expect(429);
    await forgot('203.0.113.21').expect(202);
  });

  it('limits public event ingestion per user, else per IP, with its own preset', async () => {
    const send = (ip: string, token?: string) => {
      const req = ctx.http.post('/api/v1/events').set('x-forwarded-for', ip);
      return (token ? auth(req, token) : req).send({ platform: 'web', events: [{}] });
    };
    await send('203.0.113.30').expect(202);
    await send('203.0.113.30').expect(202);
    const limited = await send('203.0.113.30').expect(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    await send('203.0.113.31').expect(202);

    // A signed-in user has one bucket wherever they connect from.
    const viewer = await createLoggedInUser(ctx);
    await send('203.0.113.30', viewer.accessToken).expect(202);
    await send('203.0.113.32', viewer.accessToken).expect(202);
    await send('203.0.113.33', viewer.accessToken).expect(429);
  });

  it('limits sensitive routes per signed-in user, not per IP', async () => {
    const a = await createLoggedInUser(ctx);
    const b = await createLoggedInUser(ctx);
    const username = (token: string, name: string) =>
      auth(ctx.http.patch('/api/v1/me/username'), token).send({ username: name });

    await username(a.accessToken, 'name_a_1').expect(200);
    await username(a.accessToken, 'name_a_2').expect(200);
    await username(a.accessToken, 'name_a_3').expect(429);
    // Same IP, different user → own bucket.
    await username(b.accessToken, 'name_b_1').expect(200);
  });

  it('applies the (separate) default limit to un-annotated routes and never to health checks', async () => {
    for (let i = 0; i < 4; i++)
      await ctx.http.get('/api/v1/config').set('x-forwarded-for', '198.51.100.7').expect(200);
    const limited = await ctx.http
      .get('/api/v1/config')
      .set('x-forwarded-for', '198.51.100.7')
      .expect(429);
    expect(limited.body.code).toBe('RATE_LIMITED');

    for (let i = 0; i < 10; i++) {
      await ctx.http.get('/health/live').set('x-forwarded-for', '198.51.100.7').expect(200);
    }
  });
});

@Injectable()
@MaintenanceTask({ job: JOBS.SEND_PUSH })
class RecordingTask implements MaintenanceTaskHandler {
  static runs: MaintenanceContext[] = [];
  run(context: MaintenanceContext) {
    RecordingTask.runs.push(context);
  }
}

@Injectable()
@MaintenanceTask({ job: JOBS.SEND_PUSH })
class FailingTask implements MaintenanceTaskHandler {
  run() {
    throw new Error('disk on fire');
  }
}

@Injectable()
@MaintenanceTask({ job: JOBS.SEND_PUSH })
class LastTask implements MaintenanceTaskHandler {
  static runs = 0;
  run() {
    LastTask.runs += 1;
  }
}

describe('Maintenance module (e2e)', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({
      env: { MAINTENANCE_ENABLED: 'true' },
      providers: [RecordingTask, FailingTask, LastTask],
    });
  });
  // Closing first lets the worker finish in-flight jobs; the next suite flushes the Redis DB (schedulers included).
  afterAll(() => ctx.close());
  beforeEach(() => {
    RecordingTask.runs = [];
    LastTask.runs = 0;
  });

  it('registers one repeatable job per scheduled JOB at boot, idempotently', async () => {
    const queue: Queue = ctx.get<QueuesService>(QueuesService).queue(QUEUES.MAINTENANCE);
    const expected = Object.entries(MAINTENANCE_SCHEDULES)
      .filter(([, schedule]) => schedule)
      .map(([job]) => job)
      .sort();
    await waitUntil(async () => (await queue.getJobSchedulers()).length === expected.length);
    expect((await queue.getJobSchedulers()).map((s) => s.key).sort()).toEqual(expected);

    const scheduler = ctx.get<MaintenanceScheduler>(MaintenanceScheduler);
    expect((await scheduler.registerSchedules()).sort()).toEqual(expected);
    expect(await queue.getJobSchedulers()).toHaveLength(expected.length);
    expect(expected).toContain(JOBS.DELETE_EXPIRED_ACCOUNTS);
  });

  it('dispatches to every plug-in handler of a job and reports failures after running all of them', async () => {
    const maintenance = ctx.get<MaintenanceService>(MaintenanceService);
    expect(maintenance.handlersFor(JOBS.SEND_PUSH)).toHaveLength(3);

    await expect(maintenance.run(JOBS.SEND_PUSH)).rejects.toThrow(/disk on fire/);
    // The failing handler did not prevent the others from running.
    expect(RecordingTask.runs).toHaveLength(1);
    expect(RecordingTask.runs[0]?.job).toBe(JOBS.SEND_PUSH);
    expect(LastTask.runs).toBe(1);
  });

  it('treats jobs without handlers as a no-op and finds the built-in handlers', async () => {
    const maintenance = ctx.get<MaintenanceService>(MaintenanceService);
    await expect(maintenance.run(JOBS.SEND_MAIL)).resolves.toMatchObject({
      handlers: 0,
      failures: [],
    });
    expect(maintenance.handlersFor(JOBS.DELETE_EXPIRED_ACCOUNTS).length).toBeGreaterThanOrEqual(2);
  });
});

async function waitUntil(predicate: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}
