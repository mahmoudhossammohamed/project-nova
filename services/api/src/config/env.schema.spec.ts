import { ConfigValidationError, parseConfig } from './env.schema';
import { parseDuration } from './duration';

const STRONG = 'k7Qp2vXz9LmN4rTb8WcY1eHs6UdJ0aFg3';
const KEY = Buffer.alloc(32, 7).toString('base64');
const productionEnv = (overrides: Record<string, string> = {}) => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://nova:pw@db:5432/nova',
  REDIS_URL: 'redis://redis:6379/0',
  API_PUBLIC_URL: 'https://api.example.org',
  APP_PUBLIC_URL: 'https://app.example.org',
  CORS_ORIGINS: 'https://admin.example.org',
  JWT_ACCESS_SECRET: STRONG,
  INTERNAL_API_TOKEN: `${STRONG}-internal`,
  MEDIA_SIGNING_SECRET: `${STRONG}-media`,
  DATA_ENCRYPTION_KEYS: `k1:${KEY}`,
  DATA_BLIND_INDEX_KEY: `${STRONG}-blind`,
  MALWARE_SCAN_PROVIDER: 'clamav',
  MAIL_PROVIDER: 'smtp',
  SMTP_HOST: 'smtp.example.org',
  ...overrides,
});

function issuesOf(env: Record<string, string>): string[] {
  try {
    parseConfig(env);
  } catch (error) {
    if (error instanceof ConfigValidationError) return error.issues;
    throw error;
  }
  return [];
}

describe('parseConfig', () => {
  it('boots with an empty development environment using safe local defaults', () => {
    const config = parseConfig({});
    expect(config.isProduction).toBe(false);
    expect(config.database.url).toContain('nova_api_dev');
    expect(config.redis.url).toMatch(/\/1$/);
    expect(config.jwt.accessTtlSeconds).toBe(900);
    expect(config.mail.provider).toBe('console');
  });

  it('treats blank values as unset', () => {
    expect(parseConfig({ PORT: '  ', MAIL_OUTBOX_DIR: '' }).port).toBe(3000);
  });

  it('accepts a complete production configuration', () => {
    const config = parseConfig(productionEnv());
    expect(config.isProduction).toBe(true);
    expect(config.corsOrigins).toEqual(['https://admin.example.org']);
    expect(config.apiPublicUrl).toBe('https://api.example.org');
  });

  it.each(['JWT_ACCESS_SECRET', 'INTERNAL_API_TOKEN', 'MEDIA_SIGNING_SECRET'])(
    'production refuses a missing, short or placeholder %s',
    (name) => {
      const missing = productionEnv();
      delete (missing as Record<string, string | undefined>)[name];
      expect(issuesOf(missing).join('\n')).toContain(`${name} is required`);
      expect(issuesOf(productionEnv({ [name]: 'short-secret' })).join('\n')).toContain(
        `${name} must be at least 32 characters`,
      );
      expect(
        issuesOf(productionEnv({ [name]: 'change-me-change-me-change-me-change-me' })).join('\n'),
      ).toContain('placeholder');
    },
  );

  it('production refuses the console mailer, wildcard CORS and a shared internal token', () => {
    expect(issuesOf(productionEnv({ MAIL_PROVIDER: 'console' })).join('\n')).toContain('console');
    expect(issuesOf(productionEnv({ CORS_ORIGINS: '*' })).join('\n')).toContain('CORS_ORIGINS');
    expect(issuesOf(productionEnv({ INTERNAL_API_TOKEN: STRONG })).join('\n')).toContain(
      'must differ from JWT_ACCESS_SECRET',
    );
  });

  it('production refuses weak argon2 parameters', () => {
    expect(issuesOf(productionEnv({ ARGON2_MEMORY_KIB: '1024' })).join('\n')).toContain('ARGON2');
  });

  describe('security configuration', () => {
    it('production requires encryption keys, a blind-index key and an explicit malware-scan choice', () => {
      const missing = productionEnv();
      for (const name of [
        'DATA_ENCRYPTION_KEYS',
        'DATA_BLIND_INDEX_KEY',
        'MALWARE_SCAN_PROVIDER',
      ]) {
        delete (missing as Record<string, string | undefined>)[name];
      }
      const issues = issuesOf(missing).join('\n');
      expect(issues).toContain('DATA_ENCRYPTION_KEYS is required');
      expect(issues).toContain('DATA_BLIND_INDEX_KEY is required');
      expect(issues).toContain('MALWARE_SCAN_PROVIDER must be set explicitly');
    });

    it.each(['bad', 'k1:short', `k1:${KEY},k1:${KEY}`, `bad id:${KEY}`])(
      'rejects the malformed encryption key list %s',
      (value) => {
        expect(issuesOf(productionEnv({ DATA_ENCRYPTION_KEYS: value })).join('\n')).toContain(
          'DATA_ENCRYPTION_KEYS',
        );
      },
    );

    it('the first encryption key is the active one and every key can decrypt', () => {
      const other = Buffer.alloc(32, 9).toString('base64');
      const config = parseConfig(productionEnv({ DATA_ENCRYPTION_KEYS: `k2:${other},k1:${KEY}` }));
      expect(config.encryption.activeKeyId).toBe('k2');
      expect(config.encryption.keys.map((k) => k.id)).toEqual(['k2', 'k1']);
    });

    it('refuses the active JWT secret inside the verify-only list and weak previous secrets', () => {
      expect(issuesOf(productionEnv({ JWT_ACCESS_SECRET_PREVIOUS: STRONG })).join('\n')).toContain(
        'must not contain the active',
      );
      expect(issuesOf(productionEnv({ JWT_ACCESS_SECRET_PREVIOUS: 'short' })).join('\n')).toContain(
        'JWT_ACCESS_SECRET_PREVIOUS must be at least 32',
      );
    });

    it('production refuses the console SMS provider; phone verification is off without a provider', () => {
      expect(issuesOf(productionEnv({ SMS_PROVIDER: 'console' })).join('\n')).toContain(
        'SMS_PROVIDER=console',
      );
      expect(parseConfig(productionEnv()).auth.phone.provider).toBeNull();
      expect(parseConfig({}).auth.phone.provider).toBe('console');
      expect(issuesOf(productionEnv({ SMS_PROVIDER: 'twilio' })).join('\n')).toContain('TWILIO_');
    });

    it('requires MFA for staff in production by default, and lets the operator decide', () => {
      expect(parseConfig(productionEnv()).auth.requireMfaForStaff).toBe(true);
      expect(
        parseConfig(productionEnv({ STAFF_REQUIRE_MFA: 'false' })).auth.requireMfaForStaff,
      ).toBe(false);
      expect(parseConfig({}).auth.requireMfaForStaff).toBe(false);
    });

    it('an OIDC issuer needs client ids, and https in production', () => {
      expect(issuesOf({ OAUTH_OIDC_ISSUER: 'https://id.example.org' }).join('\n')).toContain(
        'OAUTH_OIDC_CLIENT_IDS',
      );
      expect(
        issuesOf(
          productionEnv({ OAUTH_OIDC_ISSUER: 'http://id.example.org', OAUTH_OIDC_CLIENT_IDS: 'a' }),
        ).join('\n'),
      ).toContain('https');
    });
  });

  it('reports every problem at once (schema and cross-field checks)', () => {
    expect(issuesOf({ PORT: 'abc', API_PUBLIC_URL: 'not-a-url' }).length).toBeGreaterThanOrEqual(2);
    expect(
      issuesOf({ JWT_ACCESS_TTL: '5s', MAIL_FROM: 'nonsense', MAIL_PROVIDER: 'smtp' }).length,
    ).toBe(3);
  });

  it('requires SMTP_HOST for the smtp mailer', () => {
    expect(issuesOf({ MAIL_PROVIDER: 'smtp' }).join('\n')).toContain('SMTP_HOST');
  });
});

describe('parseDuration', () => {
  it.each([
    ['900', 900],
    ['15m', 900],
    ['2h', 7200],
    ['7d', 604_800],
    ['30s', 30],
  ])('parses %s', (input, seconds) => {
    expect(parseDuration(input)).toBe(seconds);
  });

  it.each(['', 'abc', '-5m', '1.5h', '10x'])('rejects %p', (input) => {
    expect(() => parseDuration(input)).toThrow();
  });
});

describe('metrics configuration', () => {
  it('is off by default', () => {
    expect(parseConfig(productionEnv()).metrics).toEqual({
      enabled: false,
      token: null,
      allowedIps: [],
    });
  });

  it('refuses an enabled endpoint without any access control', () => {
    expect(() => parseConfig(productionEnv({ METRICS_ENABLED: 'true' }))).toThrow(/METRICS_TOKEN/);
  });

  it('refuses a weak token in production', () => {
    expect(() =>
      parseConfig(productionEnv({ METRICS_ENABLED: 'true', METRICS_TOKEN: 'short' })),
    ).toThrow(/METRICS_TOKEN must be at least 32/);
  });

  it('parses the IP allow-list', () => {
    const cfg = parseConfig(
      productionEnv({ METRICS_ENABLED: 'true', METRICS_ALLOWED_IPS: '10.0.0.0/8, 127.0.0.1' }),
    );
    expect(cfg.metrics.allowedIps).toEqual(['10.0.0.0/8', '127.0.0.1']);
  });
});
