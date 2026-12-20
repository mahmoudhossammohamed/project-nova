import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnvFiles } from '../src/config/load-env';
import { splitDatabaseUrl } from '../src/database/prisma.service';
import { runSeed } from '../src/database/seed';
import { PrismaClient } from '../src/generated/prisma/client';

async function main(): Promise<void> {
  loadEnvFiles();
  const url = process.env.DATABASE_URL ?? 'postgresql://nova:nova@localhost:5432/nova_api_dev';
  if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required in production');
  }
  const { connectionString, schema } = splitDatabaseUrl(url);
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }, { schema }) });
  try {
    const result = await runSeed(prisma, { log: (message) => console.log(`[seed] ${message}`) });
    console.log(`[seed] done: ${JSON.stringify(result)}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`[seed] failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
