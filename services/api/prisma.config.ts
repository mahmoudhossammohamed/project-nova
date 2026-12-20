import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// Same lookup order as the application (src/config/load-env.ts): service-local .env, then repo-root .env.
dotenv.config({
  path: [path.join(__dirname, '.env'), path.join(__dirname, '../../.env')],
  quiet: true,
});

const DEV_DATABASE_URL = 'postgresql://nova:nova@localhost:5432/nova_api_dev';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // The dev fallback is never used in production: a missing DATABASE_URL must fail loudly there.
    url:
      process.env.DATABASE_URL ?? (process.env.NODE_ENV === 'production' ? '' : DEV_DATABASE_URL),
  },
});
