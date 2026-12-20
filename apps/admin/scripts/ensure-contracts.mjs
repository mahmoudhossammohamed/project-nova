// Builds @nova/shared-contracts when its dist is missing or older than its sources.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const pkg = join(root, 'packages/shared-contracts');
const dist = join(pkg, 'dist/index.js');

function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') newest = Math.max(newest, newestMtime(full));
    } else if (entry.name.endsWith('.ts')) {
      newest = Math.max(newest, statSync(full).mtimeMs);
    }
  }
  return newest;
}

const stale = !existsSync(dist) || statSync(dist).mtimeMs < newestMtime(join(pkg, 'src'));
if (stale) {
  console.log('[admin] building @nova/shared-contracts …');
  execFileSync('npm', ['run', 'build', '-w', '@nova/shared-contracts'], {
    cwd: root,
    stdio: 'inherit',
  });
}
