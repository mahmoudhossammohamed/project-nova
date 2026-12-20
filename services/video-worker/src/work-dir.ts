import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TransientProcessingError } from './errors';

/** Creates a private per-job directory, runs `fn`, and always removes the directory afterwards. */
export async function withWorkDir<T>(
  root: string,
  label: string,
  fn: (dir: string) => Promise<T>,
): Promise<T> {
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const safeLabel = label.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
  const dir = path.join(root, `${safeLabel}-${randomUUID()}`);
  await fs.mkdir(dir, { mode: 0o700 });
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Fails (retryably) when the work volume cannot hold the expected intermediate files. */
export async function assertFreeSpace(dir: string, requiredBytes: number): Promise<void> {
  let stats;
  try {
    stats = await fs.statfs(dir);
  } catch {
    return; // statfs unsupported: let the OS report ENOSPC later
  }
  const free = Number(stats.bavail) * Number(stats.bsize);
  if (free < requiredBytes) {
    throw new TransientProcessingError(
      `Not enough free disk space in ${dir}: ${Math.round(free / 1e6)} MB available, ${Math.round(requiredBytes / 1e6)} MB needed`,
    );
  }
}

/** Removes stale per-job directories left behind by crashed processes (best effort, at boot). */
export async function removeStaleWorkDirs(root: string, maxAgeMs: number): Promise<number> {
  let removed = 0;
  let entries: string[];
  try {
    entries = await fs.readdir(root);
  } catch {
    return 0;
  }
  const cutoff = Date.now() - maxAgeMs;
  for (const name of entries) {
    const full = path.join(root, name);
    try {
      const stat = await fs.stat(full);
      if (stat.isDirectory() && stat.mtimeMs < cutoff) {
        await fs.rm(full, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // another process may have removed it
    }
  }
  return removed;
}
