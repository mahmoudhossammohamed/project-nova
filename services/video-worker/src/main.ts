import { createStorageProvider } from '@nova/storage';
import { ApiClient } from './api-client';
import { ConfigError, loadConfig } from './config';
import { startHealthServer } from './health';
import type { JobContext } from './jobs';
import { createLogger } from './logger';
import { removeStaleWorkDirs } from './work-dir';
import { startWorkers } from './worker';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(78); // EX_CONFIG
    }
    throw err;
  }

  const logger = createLogger(config.logLevel, config.nodeEnv);
  const storage = createStorageProvider(config.storage);
  const api = new ApiClient({ ...config.api, logger });
  const ctx: JobContext = { config, storage, api, logger };

  const removed = await removeStaleWorkDirs(config.tmpDir, 60 * 60 * 1000);
  if (removed > 0) logger.info({ removed }, 'removed stale work directories');

  let shuttingDown = false;
  const handle = startWorkers(ctx);
  const health = await startHealthServer(
    {
      redis: handle.connection,
      ffmpegPath: config.ffmpeg.ffmpegPath,
      ffprobePath: config.ffmpeg.ffprobePath,
      logger,
      isShuttingDown: () => shuttingDown,
    },
    config.healthPort,
    config.healthHost,
  );
  logger.info(
    {
      healthPort: health.port,
      storage: storage.name,
      videoConcurrency: config.videoConcurrency,
      storyConcurrency: config.storyConcurrency,
      queuePrefix: config.queuePrefix,
      preset: config.ffmpeg.preset,
    },
    'video worker started',
  );

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal, graceMs: config.shutdownGraceMs }, 'shutting down');
    try {
      await handle.close(config.shutdownGraceMs);
      await health.close();
      logger.info('shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) =>
    logger.error({ err: reason }, 'unhandled rejection'),
  );
}

main().catch((err: unknown) => {
  process.stderr.write(
    `Fatal error while starting the video worker: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
  );
  process.exit(1);
});
