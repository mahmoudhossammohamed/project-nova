import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { AppConfigService, ConfigValidationError, loadEnvFiles } from './config';

async function bootstrap(): Promise<void> {
  loadEnvFiles();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  configureApp(app);
  const config = app.get(AppConfigService);
  await app.listen(config.port, config.host);
  app
    .get(Logger)
    .log(`${config.appName} API listening on ${config.host}:${config.port} (${config.env})`);
}

bootstrap().catch((err: unknown) => {
  const message =
    err instanceof ConfigValidationError
      ? err.message
      : err instanceof Error
        ? (err.stack ?? err.message)
        : String(err);
  process.stderr.write(`Failed to start the API:\n${message}\n`);
  process.exit(1);
});
