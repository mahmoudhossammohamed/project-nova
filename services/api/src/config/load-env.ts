import * as path from 'node:path';
import { config as loadDotenv } from 'dotenv';

/**
 * Loads `.env` files into `process.env` (existing variables always win):
 * first `services/api/.env`, then the monorepo root `.env`.
 * Call once at process start (main.ts, scripts, prisma.config.ts); never in tests.
 */
export function loadEnvFiles(): void {
  const serviceRoot = path.resolve(__dirname, '..', '..');
  const repoRoot = path.resolve(serviceRoot, '..', '..');
  loadDotenv({ path: path.join(serviceRoot, '.env'), quiet: true });
  loadDotenv({ path: path.join(repoRoot, '.env'), quiet: true });
}
