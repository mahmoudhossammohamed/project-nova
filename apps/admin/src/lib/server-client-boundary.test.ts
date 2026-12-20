// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

const isClientModule = (source: string) => /^\s*(['"])use client\1/.test(source);

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/')
    ? join(SRC, spec.slice(2))
    : spec.startsWith('.')
      ? resolve(dirname(from), spec)
      : null;
  if (!base) return null;
  for (const candidate of [`${base}.tsx`, `${base}.ts`, join(base, 'index.tsx')]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      /* try next */
    }
  }
  return null;
}

describe('server → client component boundary', () => {
  // A server component that *calls* a function exported from a 'use client' module crashes at render time
  // ("Attempted to call x() from the server"), which no type check catches. Only components may cross.
  it('server modules import only components (PascalCase) and types from client modules', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const source = readFileSync(file, 'utf8');
      if (isClientModule(source)) continue;
      const importRe = /import\s+(?!type\b)\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g;
      for (const match of source.matchAll(importRe)) {
        const target = resolveImport(file, match[2]!);
        if (!target || !isClientModule(readFileSync(target, 'utf8'))) continue;
        for (const part of match[1]!.split(',')) {
          const name = part
            .trim()
            .split(/\s+as\s+/)[0]!
            .trim();
          if (name && !name.startsWith('type ') && !/^[A-Z]/.test(name)) {
            offenders.push(`${file.slice(SRC.length + 1)} imports ${name} from ${match[2]}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
