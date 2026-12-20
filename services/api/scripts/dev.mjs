// Development runner: incremental `tsc --watch` + `node --watch` on the compiled output.
// (tsx/esbuild cannot be used: NestJS dependency injection needs `emitDecoratorMetadata`.)
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tscBin = resolve(root, '../../node_modules/typescript/bin/tsc');

const children = [];
const run = (command, args) => {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit' });
  children.push(child);
  child.on('exit', (code) => {
    if (code) shutdown(code);
  });
  return child;
};

function shutdown(code = 0) {
  for (const child of children) child.kill('SIGTERM');
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

// first build synchronously so `dist/main.js` exists, then watch.
const build = spawn(process.execPath, [tscBin, '-p', 'tsconfig.build.json'], {
  cwd: root,
  stdio: 'inherit',
});
build.on('exit', (code) => {
  if (code !== 0 && !existsSync(resolve(root, 'dist/main.js'))) process.exit(code ?? 1);
  run(process.execPath, [tscBin, '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput']);
  run(process.execPath, ['--watch', '--watch-path=dist', 'dist/main.js']);
});
