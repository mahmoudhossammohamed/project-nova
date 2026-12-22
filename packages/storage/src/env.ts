import * as fs from 'node:fs';
import * as path from 'node:path';
import { StorageConfigError } from './errors';
import { trimTrailingSlash } from './keys';
import type { StorageConfig } from './types';

/** Dev-only default signing secret; `storageConfigFromEnv` refuses it when `NODE_ENV=production`. */
export const DEV_MEDIA_SIGNING_SECRET = 'dev-only-media-signing-secret-do-not-use-in-production';
export const DEFAULT_DEV_API_PUBLIC_URL = 'http://localhost:3000';

const MIN_SECRET_LENGTH_PRODUCTION = 32;
const MIN_SECRET_LENGTH_DEV = 16;
const PLACEHOLDER_SECRET = /change[-_ ]?me|placeholder|example|replace[-_ ]?me|dev-only/i;

export type StorageEnv = Record<string, string | undefined>;

export interface StorageEnvOptions {
  /** Directory used to locate the workspace root for the default `STORAGE_LOCAL_DIR`. */
  cwd?: string;
}

function parseBool(
  raw: string | undefined,
  name: string,
  issues: string[],
  fallback: boolean,
): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = raw.trim().toLowerCase();
  if (['true', '1', 'yes'].includes(v)) return true;
  if (['false', '0', 'no'].includes(v)) return false;
  issues.push(`${name} must be "true" or "false" (got "${raw}")`);
  return fallback;
}

function validateUrl(raw: string | undefined, name: string, issues: string[]): string | undefined {
  if (!raw || raw.trim() === '') return undefined;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol');
    return trimTrailingSlash(raw.trim());
  } catch {
    issues.push(`${name} must be an absolute http(s) URL (got "${raw}")`);
    return undefined;
  }
}

/** Walks up from `start` to the npm-workspaces root (package.json with `workspaces`). */
export function findWorkspaceRoot(start: string): string | undefined {
  let dir = path.resolve(start);
  for (;;) {
    const manifest = path.join(dir, 'package.json');
    try {
      const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8')) as { workspaces?: unknown };
      if (parsed.workspaces) return dir;
    } catch {
      /* no readable manifest here */
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/**
 * Builds a validated `StorageConfig` from the shared environment catalogue
 * (docs/api/API_CONTRACT.md §6). All problems are reported together in a `StorageConfigError`.
 *
 * - `STORAGE_PROVIDER` `local`|`s3` (default `local` outside production, required in production)
 * - local: `STORAGE_LOCAL_DIR` (default `<workspace root>/.data/storage` so API and worker share it in dev),
 *   `API_PUBLIC_URL`, `MEDIA_SIGNING_SECRET`, optional `CDN_BASE_URL`
 * - s3: `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` (default `us-east-1`),
 *   optional `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`, `CDN_BASE_URL`
 * - production refuses `local` unless `STORAGE_ALLOW_LOCAL_IN_PRODUCTION=true`, and refuses weak/dev signing secrets
 */
export function storageConfigFromEnv(
  env: StorageEnv = process.env,
  options: StorageEnvOptions = {},
): StorageConfig {
  const issues: string[] = [];
  const production = (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const providerRaw = env.STORAGE_PROVIDER?.trim().toLowerCase();

  let provider: 'local' | 's3' | undefined;
  if (!providerRaw) {
    if (production) issues.push('STORAGE_PROVIDER is required in production ("s3" recommended)');
    else provider = 'local';
  } else if (providerRaw === 'local' || providerRaw === 's3') {
    provider = providerRaw;
  } else {
    issues.push(`STORAGE_PROVIDER must be "local" or "s3" (got "${env.STORAGE_PROVIDER}")`);
  }

  const cdnBaseUrl = validateUrl(env.CDN_BASE_URL, 'CDN_BASE_URL', issues);

  if (provider === 'local') {
    const allowLocal = parseBool(
      env.STORAGE_ALLOW_LOCAL_IN_PRODUCTION,
      'STORAGE_ALLOW_LOCAL_IN_PRODUCTION',
      issues,
      false,
    );
    if (production && !allowLocal) {
      issues.push(
        'the "local" storage provider is not allowed in production; use STORAGE_PROVIDER=s3 ' +
          'or set STORAGE_ALLOW_LOCAL_IN_PRODUCTION=true to acknowledge the single-node limitation',
      );
    }

    let rootDir = env.STORAGE_LOCAL_DIR?.trim();
    if (!rootDir) {
      const root = findWorkspaceRoot(options.cwd ?? process.cwd());
      if (production || !root) {
        issues.push('STORAGE_LOCAL_DIR is required for the local provider');
      } else {
        rootDir = path.join(root, '.data', 'storage');
      }
    }
    if (rootDir) rootDir = path.resolve(options.cwd ?? process.cwd(), rootDir);

    const apiPublicUrl =
      validateUrl(env.API_PUBLIC_URL, 'API_PUBLIC_URL', issues) ??
      (production ? undefined : DEFAULT_DEV_API_PUBLIC_URL);
    if (!apiPublicUrl && !env.API_PUBLIC_URL) {
      issues.push('API_PUBLIC_URL is required for the local provider in production');
    }

    let signingSecret = env.MEDIA_SIGNING_SECRET?.trim();
    if (!signingSecret) {
      if (production) issues.push('MEDIA_SIGNING_SECRET is required in production');
      else signingSecret = DEV_MEDIA_SIGNING_SECRET;
    } else if (production) {
      if (signingSecret.length < MIN_SECRET_LENGTH_PRODUCTION) {
        issues.push(
          `MEDIA_SIGNING_SECRET must be at least ${MIN_SECRET_LENGTH_PRODUCTION} characters in production`,
        );
      }
      if (PLACEHOLDER_SECRET.test(signingSecret)) {
        issues.push('MEDIA_SIGNING_SECRET looks like a placeholder/dev value; set a random secret');
      }
    } else if (signingSecret.length < MIN_SECRET_LENGTH_DEV) {
      issues.push(`MEDIA_SIGNING_SECRET must be at least ${MIN_SECRET_LENGTH_DEV} characters`);
    }

    if (issues.length > 0 || !rootDir || !apiPublicUrl || !signingSecret) {
      throw new StorageConfigError(issues);
    }
    return { provider: 'local', rootDir, apiPublicUrl, signingSecret, cdnBaseUrl };
  }

  if (provider === 's3') {
    const bucket = env.S3_BUCKET?.trim();
    const accessKeyId = env.S3_ACCESS_KEY_ID?.trim();
    const secretAccessKey = env.S3_SECRET_ACCESS_KEY?.trim();
    const region = env.S3_REGION?.trim() || 'us-east-1';
    const endpoint = validateUrl(env.S3_ENDPOINT, 'S3_ENDPOINT', issues);
    const forcePathStyle = parseBool(env.S3_FORCE_PATH_STYLE, 'S3_FORCE_PATH_STYLE', issues, false);

    if (!bucket) issues.push('S3_BUCKET is required for the s3 provider');
    else if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
      issues.push(`S3_BUCKET "${bucket}" is not a valid bucket name`);
    }
    if (!accessKeyId) issues.push('S3_ACCESS_KEY_ID is required for the s3 provider');
    if (!secretAccessKey) issues.push('S3_SECRET_ACCESS_KEY is required for the s3 provider');

    if (issues.length > 0 || !bucket || !accessKeyId || !secretAccessKey) {
      throw new StorageConfigError(issues);
    }
    return {
      provider: 's3',
      bucket,
      region,
      endpoint,
      forcePathStyle,
      accessKeyId,
      secretAccessKey,
      cdnBaseUrl,
    };
  }

  throw new StorageConfigError(issues);
}
