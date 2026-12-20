/* Syncs the schema of the e2e database (`nova_api_test`) before the suites run. */
const { execFileSync } = require('node:child_process');
const path = require('node:path');

module.exports = async () => {
  const url =
    process.env.TEST_DATABASE_URL ?? 'postgresql://nova:nova@localhost:5432/nova_api_test';
  if (!/_test(\?|$)/.test(url)) {
    throw new Error('Refusing to run e2e tests: the database name must end with "_test"');
  }
  const root = path.resolve(__dirname, '..');
  execFileSync(
    process.execPath,
    [require.resolve('prisma/build/index.js', { paths: [root] }), 'db', 'push'],
    { cwd: root, env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' },
  );
  // pg_trgm indexes of /search (Prisma cannot express them)
  execFileSync(process.execPath, [path.join(root, 'scripts/apply-search-indexes.mjs')], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
};
