export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface ThrottlePresetConfig {
  ttlSeconds: number;
  limit: number;
}

/** Fully validated, typed application configuration (see `parseConfig`). */
export interface AppConfig {
  env: 'development' | 'test' | 'production';
  isProduction: boolean;
  isTest: boolean;
  appName: string;
  port: number;
  host: string;
  logLevel: LogLevel;
  /** Public base URL of this API (no trailing slash). */
  apiPublicUrl: string;
  /** Public web URL used in e-mail links and share pages (no trailing slash). */
  appPublicUrl: string;
  deepLinkScheme: string;
  /** Value for Express `trust proxy`. */
  trustProxy: boolean | number | string;
  corsOrigins: string[];
  swaggerEnabled: boolean;
  bodyLimit: string;
  database: { url: string; poolMax: number };
  /** `queuePrefix` is the BullMQ key prefix; the video worker must use the same value (`QUEUE_PREFIX`). */
  redis: { url: string; queuePrefix: string };
  jwt: { accessSecret: string; accessTtlSeconds: number; issuer: string; audience: string };
  internalApiToken: string;
  mediaSigningSecret: string;
  mediaUrlTtlSeconds: number;
  auth: {
    refreshTokenTtlDays: number;
    emailVerificationTtlHours: number;
    passwordResetTtlMinutes: number;
    loginMaxFailedAttempts: number;
    loginFailureWindowSeconds: number;
    registrationOpenDefault: boolean;
    argon2: { memoryCost: number; timeCost: number; parallelism: number };
  };
  mail: {
    provider: 'console' | 'smtp';
    from: string;
    outboxDir?: string;
    queueEnabled: boolean;
    smtp: {
      host?: string;
      port: number;
      user?: string;
      password?: string;
      secure: boolean;
    };
  };
  accountDeletionGraceDays: number;
  uploads: { maxVideoMb: number; maxVideoSeconds: number; maxImageMb: number };
  throttle: {
    default: ThrottlePresetConfig;
    auth: ThrottlePresetConfig;
    sensitive: ThrottlePresetConfig;
    report: ThrottlePresetConfig;
  };
  notifyFollowersOnPublish: boolean;
  maintenanceEnabled: boolean;
  links: { privacyPolicyUrl: string | null; termsOfServiceUrl: string | null };
  mobile: {
    androidAppId: string | null;
    androidSha256CertFingerprints: string[];
    iosTeamId: string | null;
    iosBundleId: string | null;
    /** Store fallbacks of the share landing pages (no hardcoded stores). */
    androidStoreUrl: string | null;
    iosStoreUrl: string | null;
  };
  fcm: {
    serviceAccountJson: string | null;
    serviceAccountPath: string | null;
    /** `false` = deliver pushes inline instead of through the BullMQ `push` queue (tests). */
    queueEnabled: boolean;
  };
  /** Prometheus `/metrics` endpoint: disabled by default; needs a bearer token and/or an IP allow-list. */
  metrics: { enabled: boolean; token: string | null; allowedIps: string[] };
}
