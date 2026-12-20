// Proves that prisma/migrations produce exactly prisma/schema.prisma: applies every migration to a brand-new
// scratch database and fails when `prisma migrate diff` is not empty. Usage (needs a role that may CREATE DATABASE):
//   ADMIN_DATABASE_URL=postgresql://nova:nova@localhost:5432/postgres npm run prisma:migrate:verify -w @nova/api
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const adminUrl = process.env.ADMIN_DATABASE_URL ?? 'postgresql://nova:nova@localhost:5432/postgres';
const dbName = `nova_migcheck_${randomBytes(4).toString('hex')}`;
const scratchUrl = new URL(adminUrl);
scratchUrl.pathname = `/${dbName}`;
const prisma = createRequire(import.meta.url).resolve('prisma/build/index.js');
const run = (args) =>
  execFileSync(process.execPath, [prisma, ...args], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: scratchUrl.toString() },
    encoding: 'utf8',
  });

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
let failed = false;
try {
  await admin.query(`CREATE DATABASE ${dbName}`);
  run(['migrate', 'deploy']);
  try {
    run([
      'migrate',
      'diff',
      '--from-config-datasource',
      '--to-schema',
      'prisma/schema.prisma',
      '--exit-code',
    ]);
    console.log('migrations match prisma/schema.prisma (empty diff)');
  } catch (error) {
    failed = true;
    console.error('Schema drift: create a migration (npm run prisma:migrate:dev -w @nova/api)');
    console.error(String(error.stdout ?? error.message));
  }
} finally {
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
}
process.exit(failed ? 1 : 0);
