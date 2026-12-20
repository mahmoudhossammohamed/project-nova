import { strict as assert } from 'node:assert';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import {
  DEV_MEDIA_SIGNING_SECRET,
  LocalStorageProvider,
  S3StorageProvider,
  StorageConfigError,
  createStorageProvider,
  storageConfigFromEnv,
} from '../index';
import { makeTempDir, removeDir } from './helpers';

const prodLocal = {
  NODE_ENV: 'production',
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIR: '/var/lib/nova',
  API_PUBLIC_URL: 'https://api.example.com',
  MEDIA_SIGNING_SECRET: 'x'.repeat(48),
};
const s3Env = {
  STORAGE_PROVIDER: 's3',
  S3_BUCKET: 'nova-media',
  S3_ACCESS_KEY_ID: 'AKIA_TEST',
  S3_SECRET_ACCESS_KEY: 'secret',
};

function issuesOf(env: Record<string, string>): string[] {
  try {
    storageConfigFromEnv(env);
  } catch (err) {
    assert.ok(err instanceof StorageConfigError);
    return err.issues;
  }
  assert.fail('expected a StorageConfigError');
}

describe('storageConfigFromEnv', () => {
  test('dev defaults: local provider under <workspace>/.data/storage with a dev secret', () => {
    const cfg = storageConfigFromEnv({}, { cwd: __dirname });
    assert.equal(cfg.provider, 'local');
    if (cfg.provider !== 'local') return;
    assert.ok(
      cfg.rootDir.endsWith(path.join('project-nova', '.data', 'storage')) ||
        cfg.rootDir.endsWith(path.join('.data', 'storage')),
    );
    assert.equal(cfg.apiPublicUrl, 'http://localhost:3000');
    assert.equal(cfg.signingSecret, DEV_MEDIA_SIGNING_SECRET);
  });

  test('relative STORAGE_LOCAL_DIR resolves against cwd; URLs lose trailing slashes', () => {
    const cfg = storageConfigFromEnv(
      {
        STORAGE_LOCAL_DIR: 'media',
        API_PUBLIC_URL: 'http://localhost:4000//',
        MEDIA_SIGNING_SECRET: 's'.repeat(20),
      },
      { cwd: '/srv/app' },
    );
    assert.deepEqual(cfg.provider === 'local' && [cfg.rootDir, cfg.apiPublicUrl], [
      '/srv/app/media',
      'http://localhost:4000',
    ]);
  });

  test('production refuses the local provider unless explicitly allowed', () => {
    assert.match(issuesOf(prodLocal).join('\n'), /not allowed in production/);
    const cfg = storageConfigFromEnv({ ...prodLocal, STORAGE_ALLOW_LOCAL_IN_PRODUCTION: 'true' });
    assert.equal(cfg.provider, 'local');
  });

  test('production requires an explicit provider, strong non-placeholder secret and api url', () => {
    assert.match(issuesOf({ NODE_ENV: 'production' }).join('\n'), /STORAGE_PROVIDER is required/);
    const base = { ...prodLocal, STORAGE_ALLOW_LOCAL_IN_PRODUCTION: 'true' };
    assert.match(issuesOf({ ...base, MEDIA_SIGNING_SECRET: 'short' }).join('\n'), /at least 32/);
    assert.match(
      issuesOf({ ...base, MEDIA_SIGNING_SECRET: DEV_MEDIA_SIGNING_SECRET }).join('\n'),
      /placeholder/,
    );
    assert.match(
      issuesOf({ ...base, MEDIA_SIGNING_SECRET: 'change-me-'.repeat(5) }).join('\n'),
      /placeholder/,
    );
    assert.match(
      issuesOf({ ...base, MEDIA_SIGNING_SECRET: '' }).join('\n'),
      /MEDIA_SIGNING_SECRET is required/,
    );
    assert.match(
      issuesOf({ ...base, API_PUBLIC_URL: '' }).join('\n'),
      /API_PUBLIC_URL is required/,
    );
    assert.match(
      issuesOf({ ...base, STORAGE_LOCAL_DIR: '' }).join('\n'),
      /STORAGE_LOCAL_DIR is required/,
    );
  });

  test('reports every problem at once and rejects bad values', () => {
    const issues = issuesOf({
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'not a url',
      S3_FORCE_PATH_STYLE: 'maybe',
      CDN_BASE_URL: 'ftp://cdn',
    });
    assert.ok(issues.length >= 5, issues.join('|'));
    assert.match(issues.join('\n'), /S3_BUCKET is required/);
    assert.match(issues.join('\n'), /S3_ENDPOINT must be an absolute/);
    assert.match(issues.join('\n'), /S3_FORCE_PATH_STYLE/);
    assert.match(issues.join('\n'), /CDN_BASE_URL/);
    assert.match(issuesOf({ STORAGE_PROVIDER: 'gcs' }).join('\n'), /must be "local" or "s3"/);
  });

  test('s3 config: defaults, MinIO-style path-style endpoint and CDN', () => {
    assert.deepEqual(storageConfigFromEnv(s3Env), {
      provider: 's3',
      bucket: 'nova-media',
      region: 'us-east-1',
      endpoint: undefined,
      forcePathStyle: false,
      accessKeyId: 'AKIA_TEST',
      secretAccessKey: 'secret',
      cdnBaseUrl: undefined,
    });
    const cfg = storageConfigFromEnv({
      ...s3Env,
      NODE_ENV: 'production',
      S3_ENDPOINT: 'http://minio:9000/',
      S3_FORCE_PATH_STYLE: 'true',
      S3_REGION: 'eu-west-1',
      CDN_BASE_URL: 'https://cdn.example.com/',
    });
    assert.deepEqual(
      cfg.provider === 's3' && [cfg.endpoint, cfg.forcePathStyle, cfg.region, cfg.cdnBaseUrl],
      ['http://minio:9000', true, 'eu-west-1', 'https://cdn.example.com'],
    );
  });

  test('createStorageProvider builds the matching provider', async () => {
    const dir = await makeTempDir('factory-');
    try {
      const local = createStorageProvider({
        provider: 'local',
        rootDir: dir,
        apiPublicUrl: 'http://localhost:3000',
        signingSecret: DEV_MEDIA_SIGNING_SECRET,
      });
      assert.ok(local instanceof LocalStorageProvider);
      assert.equal(local.name, 'local');
      const s3 = createStorageProvider(storageConfigFromEnv(s3Env));
      assert.ok(s3 instanceof S3StorageProvider);
      assert.equal(s3.name, 's3');
      assert.throws(() => createStorageProvider({ provider: 'nope' } as never), StorageConfigError);
    } finally {
      await removeDir(dir);
    }
  });
});
