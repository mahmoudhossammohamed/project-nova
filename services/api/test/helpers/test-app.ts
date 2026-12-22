import 'reflect-metadata';
import type { INestApplication, Provider, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { AccountStateService } from '../../src/common/auth';
import { MailOutbox } from '../../src/common/mail';
import { STORAGE_PROVIDER } from '../../src/common/media';
import { RedisService } from '../../src/common/redis';
import { AppConfigService, ENV_SOURCE } from '../../src/config';
import { PrismaService } from '../../src/database';
import { InMemoryStorageProvider } from './fake-storage';

export interface TestApp {
  app: NestExpressApplication;
  /** supertest agent bound to the app (`ctx.http.get('/api/v1/config')`). */
  http: ReturnType<typeof request>;
  prisma: PrismaService;
  redis: RedisService;
  outbox: MailOutbox;
  storage: InMemoryStorageProvider;
  config: AppConfigService;
  accountState: AccountStateService;
  get<T>(token: Parameters<INestApplication['get']>[0]): T;
  close(): Promise<void>;
}

export interface CreateTestAppOptions {
  /** Environment overrides on top of `process.env` (set by `test/setup-e2e-env.ts`). */
  env?: Record<string, string>;
  storage?: InMemoryStorageProvider;
  /** Extra controllers (probe routes) registered next to `AppModule`, behind the same global guards. */
  controllers?: Type[];
  /** Extra providers registered next to `AppModule` (e.g. `@MaintenanceTask` handlers under test). */
  providers?: Provider[];
  /** Hook to replace providers: `(builder) => builder.overrideProvider(X).useValue(y)`. */
  customize?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

/** Boots the full application exactly like `main.ts` does (same `configureApp`), minus `listen`. */
export async function createTestApp(options: CreateTestAppOptions = {}): Promise<TestApp> {
  const storage = options.storage ?? new InMemoryStorageProvider();
  let builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
    providers: options.providers ?? [],
  })
    .overrideProvider(ENV_SOURCE)
    .useValue({ ...process.env, MAIL_QUEUE_ENABLED: 'false', ...options.env })
    .overrideProvider(STORAGE_PROVIDER)
    .useValue(storage);
  if (options.customize) builder = options.customize(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
  configureApp(app);
  await app.init();

  const config = app.get(AppConfigService);
  const dbName = new URL(config.database.url).pathname;
  if (!/_test$/.test(dbName)) {
    await app.close();
    throw new Error(`Refusing to run e2e tests against database "${dbName}"`);
  }
  const prisma = app.get(PrismaService);
  const redis = app.get(RedisService);
  const outbox = app.get(MailOutbox);
  return {
    app,
    http: request(app.getHttpServer()),
    prisma,
    redis,
    outbox,
    storage,
    config,
    accountState: app.get(AccountStateService),
    get: (token) => app.get(token),
    close: () => app.close(),
  };
}

/** Truncates every table, flushes the test Redis DB and clears the mail outbox: a clean slate per test. */
export async function resetDb(ctx: TestApp): Promise<void> {
  const tables = await ctx.prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = current_schema() AND tablename NOT LIKE '\_prisma%'`;
  if (tables.length > 0) {
    const list = tables.map((t) => `"${t.tablename}"`).join(', ');
    await truncateWithDeadlockRetry(ctx, `TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  }
  await ctx.redis.client.flushdb();
  ctx.outbox.clear();
  ctx.storage.objects.clear();
  ctx.storage.deletedKeys.length = 0;
  ctx.storage.deletedPrefixes.length = 0;
  ctx.storage.failDeletes = false;
}

/**
 * The previous test can leave fire-and-forget writes in flight (activity tracking, socket disconnect
 * handlers). TRUNCATE locks tables one by one, so such a write can lock them in the opposite order
 * and Postgres aborts one side with a deadlock (SQLSTATE 40P01). Retrying the reset is safe: the
 * aborted statement had no effect.
 */
async function truncateWithDeadlockRetry(ctx: TestApp, sql: string): Promise<void> {
  const maxAttempts = 3;
  for (let attempt = 1; ; attempt++) {
    try {
      await ctx.prisma.$executeRawUnsafe(sql);
      return;
    } catch (err) {
      const deadlock = /\b40P01\b/.test((err as Error).message);
      if (!deadlock || attempt >= maxAttempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}
