import { createTestApp, type TestApp } from './helpers/test-app';

const TOKEN = 'metrics-test-token-0123456789abcdef';

describe('Prometheus /metrics (e2e)', () => {
  describe('disabled (default)', () => {
    let ctx: TestApp;
    beforeAll(async () => {
      ctx = await createTestApp();
    });
    afterAll(() => ctx.close());

    it('does not exist unless METRICS_ENABLED', async () => {
      await ctx.http.get('/metrics').expect(404);
    });
  });

  describe('enabled with token and IP allow-list', () => {
    let ctx: TestApp;
    beforeAll(async () => {
      ctx = await createTestApp({
        env: {
          METRICS_ENABLED: 'true',
          METRICS_TOKEN: TOKEN,
          METRICS_ALLOWED_IPS: '203.0.113.0/24',
          TRUST_PROXY: 'true',
        },
      });
    });
    afterAll(() => ctx.close());

    it('rejects anonymous and wrong-token callers', async () => {
      await ctx.http.get('/metrics').expect(403);
      await ctx.http.get('/metrics').set('Authorization', 'Bearer nope').expect(403);
    });

    it('serves Prometheus text with HTTP, queue and websocket series for a valid bearer token', async () => {
      await ctx.http.get('/health/live').expect(200);
      await ctx.http.get('/api/v1/me').expect(401);
      const res = await ctx.http
        .get('/metrics')
        .set('Authorization', `Bearer ${TOKEN}`)
        .expect(200);
      expect(res.headers['content-type']).toMatch(/text\/plain/);
      expect(res.text).toContain(
        'nova_http_request_duration_seconds_count{method="GET",route="/health/live",status="200"}',
      );
      expect(res.text).toMatch(
        /nova_http_request_duration_seconds_count\{method="GET",route="\/api\/v1\/me",status="401"\}/,
      );
      expect(res.text).toMatch(/nova_queue_jobs\{queue="[a-z-]+",state="waiting"\} \d+/);
      expect(res.text).toContain('nova_ws_connections ');
      expect(res.text).toContain('nova_process_cpu_user_seconds_total');
      expect(res.text).not.toContain(TOKEN);
    });

    it('accepts callers from an allowed CIDR without a token', async () => {
      await ctx.http.get('/metrics').set('X-Forwarded-For', '203.0.113.9').expect(200);
      await ctx.http.get('/metrics').set('X-Forwarded-For', '198.51.100.9').expect(403);
    });

    it('is not part of the OpenAPI document', async () => {
      const res = await ctx.http.get('/api/docs-json').expect(200);
      expect(Object.keys(res.body.paths)).not.toContain('/metrics');
    });
  });
});
