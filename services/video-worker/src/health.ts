import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Redis } from 'ioredis';
import type { Logger } from './logger';
import { runProcess } from './ffmpeg/run';

export interface HealthDeps {
  redis: Pick<Redis, 'ping'>;
  ffmpegPath: string;
  ffprobePath: string;
  logger: Logger;
  /** How long a successful FFmpeg check stays cached. */
  ffmpegCacheMs?: number;
  /** Returns false while shutting down so orchestrators stop routing/restarting. */
  isShuttingDown?: () => boolean;
}

export interface HealthReport {
  status: 'ok' | 'error';
  redis: 'ok' | 'error';
  ffmpeg: 'ok' | 'error';
  uptimeSeconds: number;
}

export function createHealthChecker(deps: HealthDeps): () => Promise<HealthReport> {
  const startedAt = Date.now();
  let ffmpegOkUntil = 0;
  const cacheMs = deps.ffmpegCacheMs ?? 60_000;

  const checkFfmpeg = async (): Promise<boolean> => {
    if (Date.now() < ffmpegOkUntil) return true;
    try {
      const [ffmpeg, ffprobe] = await Promise.all(
        [deps.ffmpegPath, deps.ffprobePath].map((bin) =>
          runProcess(bin, ['-version'], { timeoutMs: 5_000 }),
        ),
      );
      const ok = ffmpeg.exitCode === 0 && ffprobe.exitCode === 0;
      if (ok) ffmpegOkUntil = Date.now() + cacheMs;
      return ok;
    } catch {
      return false;
    }
  };

  const checkRedis = async (): Promise<boolean> => {
    try {
      const reply = await Promise.race([
        deps.redis.ping(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('redis ping timeout')), 3_000).unref(),
        ),
      ]);
      return reply === 'PONG';
    } catch {
      return false;
    }
  };

  return async () => {
    const [redis, ffmpeg] = await Promise.all([checkRedis(), checkFfmpeg()]);
    return {
      status: redis && ffmpeg ? 'ok' : 'error',
      redis: redis ? 'ok' : 'error',
      ffmpeg: ffmpeg ? 'ok' : 'error',
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    };
  };
}

/** Tiny HTTP server for container health checks: `GET /health` (redis + ffmpeg) and `GET /health/live`. */
export async function startHealthServer(
  deps: HealthDeps,
  port: number,
  host: string,
): Promise<{ server: http.Server; port: number; close: () => Promise<void> }> {
  const check = createHealthChecker(deps);
  const server = http.createServer((req, res) => {
    const url = req.url?.split('?')[0];
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return send(405, { error: 'method not allowed' });
    if (url === '/health/live') return send(200, { status: 'ok' });
    if (url === '/health' || url === '/') {
      if (deps.isShuttingDown?.()) return send(503, { status: 'shutting-down' });
      check().then(
        (report) => send(report.status === 'ok' ? 200 : 503, report),
        (err: unknown) => {
          deps.logger.error({ err }, 'health check crashed');
          send(503, { status: 'error' });
        },
      );
      return;
    }
    send(404, { error: 'not found' });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const actualPort = (server.address() as AddressInfo).port;
  return {
    server,
    port: actualPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
