/**
 * Writes the OpenAPI 3 document of the API to `packages/shared-contracts/openapi.json`.
 *
 *   npm run openapi:export -w @nova/api            # (re)generate
 *   npm run openapi:export -w @nova/api -- --check # exit 1 when the committed file is stale
 *
 * Runs from the compiled output (`tsc` first, see the npm script): tsx/esbuild cannot emit the decorator
 * metadata NestJS dependency injection needs.
 *
 * The application is created WITHOUT initialising it (no database / Redis connection is opened by the
 * lifecycle hooks), so the export works in CI without infrastructure.
 */
import 'reflect-metadata';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../app.module';
import { configureApp } from '../bootstrap';
import { createOpenApiDocument } from '../common/swagger';
import { loadEnvFiles } from '../config/load-env';

function findOutputPath(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i += 1, dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'packages', 'shared-contracts');
    if (existsSync(candidate)) return path.join(candidate, 'openapi.json');
  }
  throw new Error('Cannot locate packages/shared-contracts');
}

const OUTPUT = findOutputPath();

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, sortKeys(entry)]),
    );
  }
  return value;
}

async function main(): Promise<void> {
  loadEnvFiles();
  // The export never runs the app; development defaults keep config validation independent of secrets.
  process.env.NODE_ENV = 'development';
  process.env.LOG_LEVEL = 'silent';

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    configureApp(app, { swagger: false });
    const document = createOpenApiDocument(app);
    // Paths keep their natural (route) order; schemas are sorted so diffs stay small.
    const output = {
      ...document,
      components: document.components
        ? (sortKeys(document.components) as typeof document.components)
        : undefined,
    };
    const json = `${JSON.stringify(output, null, 2)}\n`;
    if (process.argv.includes('--check')) {
      const current = existsSync(OUTPUT) ? readFileSync(OUTPUT, 'utf8') : '';
      if (current !== json) {
        console.error(`${OUTPUT} is out of date – run "npm run openapi:export -w @nova/api"`);
        process.exitCode = 1;
      }
      return;
    }
    writeFileSync(OUTPUT, json);
    const operations = Object.values(document.paths).reduce(
      (count, item) => count + Object.keys(item ?? {}).length,
      0,
    );
    console.log(
      `OpenAPI written to ${OUTPUT} (${Object.keys(document.paths).length} paths, ${operations} operations)`,
    );
  } finally {
    await app.close();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
