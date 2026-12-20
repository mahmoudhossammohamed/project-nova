// Applies prisma/sql/search_indexes.sql (idempotent) to DATABASE_URL.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const file = resolve(dirname(fileURLToPath(import.meta.url)), '../prisma/sql/search_indexes.sql');
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query(readFileSync(file, 'utf8'));
  console.log('search indexes applied');
} finally {
  await client.end();
}
