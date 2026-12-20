/*
 * Builds the e2e database from the committed migrations: the public schema is dropped and
 * `prisma migrate deploy` is applied from scratch, so the suites always run against exactly what production gets.
 * Configure with TEST_DATABASE_URL (name must end with "_test") and TEST_REDIS_URL.
 */
const { execFileSync } = require('node:child_process');
const path = require('node:path');

module.exports = async () => {
  const url =
    process.env.TEST_DATABASE_URL ?? 'postgresql://nova:nova@localhost:5432/nova_api_test';
  if (!/_test(\?|$)/.test(url)) {
    throw new Error('Refusing to run e2e tests: the database name must end with "_test"');
  }
  const root = path.resolve(__dirname, '..');
  const { Client } = require(require.resolve('pg', { paths: [root] }));
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('DROP SCHEMA IF EXISTS _prisma_migrations CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }
  execFileSync(
    process.execPath,
    [require.resolve('prisma/build/index.js', { paths: [root] }), 'migrate', 'deploy'],
    { cwd: root, env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' },
  );
};
