import { ErrorCode } from '@nova/shared-contracts';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

describe('platform (health, config, error envelope, docs)', () => {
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

  describe('health', () => {
    it('live is unversioned and unprefixed', async () => {
      const res = await ctx.http.get('/health/live').expect(200);
      expect(res.body.status).toBe('ok');
      await ctx.http.get('/api/v1/health/live').expect(404);
    });

    it('ready checks PostgreSQL and Redis', async () => {
      const res = await ctx.http.get('/health/ready').expect(200);
      expect(res.body.status).toBe('ok');
      expect(Object.keys(res.body.details)).toEqual(expect.arrayContaining(['database', 'redis']));
    });
  });

  describe('GET /config', () => {
    it('returns flags, limits and defaults', async () => {
      const res = await ctx.http.get('/api/v1/config').expect(200);
      expect(res.body).toMatchObject({
        appName: 'PROJECT_NOVA',
        features: { stories: true, verification: false, registration: true },
        limits: { maxVideoSeconds: 180, maxVideoMb: 300, maxImageMb: 10 },
        minAppVersion: '0.0.0',
        accountDeletionGraceDays: 14,
      });
    });

    it('reflects runtime settings changes immediately after invalidation', async () => {
      const settings = ctx.get<import('../src/common/settings').AppSettingsService>(
        (await import('../src/common/settings')).AppSettingsService,
      );
      await settings.set('stories.enabled', false, null);
      const res = await ctx.http.get('/api/v1/config').expect(200);
      expect(res.body.features.stories).toBe(false);
    });
  });

  describe('error envelope', () => {
    it('unknown route → 404 NOT_FOUND envelope with request id', async () => {
      const res = await ctx.http.get('/api/v1/nope').set('x-request-id', 'req-abc-123').expect(404);
      expect(res.body).toMatchObject({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        requestId: 'req-abc-123',
        path: '/api/v1/nope',
      });
      expect(typeof res.body.timestamp).toBe('string');
      expect(res.headers['x-request-id']).toBe('req-abc-123');
    });

    it('generates a request id when none is sent', async () => {
      const res = await ctx.http.get('/api/v1/nope').expect(404);
      expect(res.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('validation errors list every invalid field', async () => {
      const res = await ctx.http
        .post('/api/v1/auth/register')
        .send({ email: 'nope', extra: 1 })
        .expect(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      const fields = (res.body.details as Array<{ field: string; message: string }>).map(
        (d) => d.field,
      );
      expect(fields).toEqual(expect.arrayContaining(['email', 'password', 'username', 'extra']));
    });

    it('malformed JSON → 400 without parser internals', async () => {
      const res = await ctx.http
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"identifier": ')
        .expect(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(res.body.message).toBe('Malformed JSON body');
    });

    it('oversized bodies → 413', async () => {
      const res = await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'x'.repeat(2_000_000), password: 'x' })
        .expect(413);
      expect(res.body.statusCode).toBe(413);
      expect(res.body.requestId).toBeDefined();
    });

    it('missing token → 401 UNAUTHORIZED', async () => {
      const res = await ctx.http.get('/api/v1/me').expect(401);
      expect(res.body.code).toBe(ErrorCode.UNAUTHORIZED);
    });

    it('invalid token → 401', async () => {
      await ctx.http.get('/api/v1/me').set('Authorization', 'Bearer not-a-jwt').expect(401);
    });
  });

  describe('security headers and CORS', () => {
    it('sets helmet headers and hides the framework', async () => {
      const res = await ctx.http.get('/health/live').expect(200);
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });

    it('allows only listed origins', async () => {
      const allowed = await ctx.http
        .options('/api/v1/config')
        .set('Origin', 'http://allowed.test')
        .set('Access-Control-Request-Method', 'GET');
      expect(allowed.headers['access-control-allow-origin']).toBe('http://allowed.test');
      const denied = await ctx.http
        .options('/api/v1/config')
        .set('Origin', 'http://evil.test')
        .set('Access-Control-Request-Method', 'GET');
      expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('Swagger', () => {
    it('serves the document with bearer auth and every implemented module', async () => {
      const res = await ctx.http.get('/api/docs-json').expect(200);
      expect(res.body.openapi).toMatch(/^3\./);
      expect(res.body.components.securitySchemes.bearer).toBeDefined();
      expect(Object.keys(res.body.paths)).toEqual(
        expect.arrayContaining([
          '/api/v1/auth/login',
          '/api/v1/me',
          '/api/v1/config',
          '/health/ready',
        ]),
      );
    });
  });
});
