// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EnvError, apiOrigin, parseEnv } from './env';

const valid = {
  API_BASE_URL: 'http://localhost:4000',
  ADMIN_SESSION_SECRET: 'a'.repeat(40),
};

describe('parseEnv', () => {
  it('applies defaults', () => {
    const env = parseEnv({ ...valid, NODE_ENV: 'development' });
    expect(env).toMatchObject({
      apiBaseUrl: 'http://localhost:4000',
      isProduction: false,
      cookieSecure: false,
      idleTimeoutMs: 30 * 60_000,
      maxSessionMs: 12 * 3_600_000,
      appName: 'PROJECT_NOVA',
    });
  });

  it('normalises the API base URL (trailing slash, /api/v1 suffix)', () => {
    expect(parseEnv({ ...valid, API_BASE_URL: 'https://api.example.com/api/v1/' }).apiBaseUrl).toBe(
      'https://api.example.com',
    );
    expect(apiOrigin(parseEnv({ ...valid, API_BASE_URL: 'https://api.example.com/base' }))).toBe(
      'https://api.example.com',
    );
  });

  it('requires the secret to be at least 32 characters', () => {
    expect(() => parseEnv({ ...valid, ADMIN_SESSION_SECRET: 'short' })).toThrow(EnvError);
    expect(() => parseEnv({ ...valid, ADMIN_SESSION_SECRET: undefined })).toThrow(
      /ADMIN_SESSION_SECRET/,
    );
  });

  it('refuses the placeholder secret in production only', () => {
    const placeholder = 'change-me-change-me-change-me-change-me-0000';
    expect(() =>
      parseEnv({ ...valid, ADMIN_SESSION_SECRET: placeholder, NODE_ENV: 'production' }),
    ).toThrow(/placeholder/);
    expect(
      parseEnv({ ...valid, ADMIN_SESSION_SECRET: placeholder, NODE_ENV: 'development' }),
    ).toBeTruthy();
  });

  it('does not echo the secret in error messages', () => {
    const secret = 'change-me-change-me-change-me-change-me-0000';
    try {
      parseEnv({ ...valid, ADMIN_SESSION_SECRET: secret, NODE_ENV: 'production' });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });

  it('uses secure cookies in production unless explicitly disabled', () => {
    expect(parseEnv({ ...valid, NODE_ENV: 'production' }).cookieSecure).toBe(true);
    expect(
      parseEnv({ ...valid, NODE_ENV: 'production', ADMIN_COOKIE_SECURE: 'false' }).cookieSecure,
    ).toBe(false);
  });

  it('validates URL-ish settings', () => {
    expect(() => parseEnv({ ...valid, API_BASE_URL: 'not a url' })).toThrow(/http\(s\)/);
    expect(() => parseEnv({ ...valid, ADMIN_MEDIA_ORIGINS: 'ftp://x' })).toThrow(
      /ADMIN_MEDIA_ORIGINS/,
    );
    const env = parseEnv({
      ...valid,
      ADMIN_MEDIA_ORIGINS: 'https://cdn.example.com/path, http://localhost:9000',
      ADMIN_ALLOWED_ORIGINS: 'admin.example.com,https://ops.example.com',
    });
    expect(env.mediaOrigins).toEqual(['https://cdn.example.com', 'http://localhost:9000']);
    expect(env.allowedHosts).toEqual(['admin.example.com', 'ops.example.com']);
  });

  it('rejects non-positive timeouts', () => {
    expect(() => parseEnv({ ...valid, ADMIN_IDLE_TIMEOUT_MINUTES: '0' })).toThrow(EnvError);
  });
});
