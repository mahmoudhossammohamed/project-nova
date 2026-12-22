/**
 * Environment for e2e tests. Runs before any test file is loaded; values here deliberately override
 * the developer's shell/.env so tests can never touch the dev database or Redis DB 1.
 */
const env = process.env;

env.NODE_ENV = 'test';
env.LOG_LEVEL = env.E2E_LOG_LEVEL ?? 'silent';
env.DATABASE_URL = env.TEST_DATABASE_URL ?? 'postgresql://nova:nova@localhost:5432/nova_api_test';
env.REDIS_URL = env.TEST_REDIS_URL ?? 'redis://localhost:6379/2';
env.JWT_ACCESS_SECRET = 'e2e-access-secret-0123456789-abcdefghijkl';
env.INTERNAL_API_TOKEN = 'e2e-internal-token-0123456789-abcdefghijk';
env.MEDIA_SIGNING_SECRET = 'e2e-media-signing-secret-0123456789-abcd';
env.API_PUBLIC_URL = 'http://api.test';
env.APP_PUBLIC_URL = 'http://app.test';
env.APP_DEEP_LINK_SCHEME = 'nova';
env.CORS_ORIGINS = 'http://allowed.test';
env.MAIL_PROVIDER = 'console';
env.STORAGE_PROVIDER = 'local';
env.STORAGE_LOCAL_DIR = '.data/e2e-storage';
// cheap hashing + generous rate limits (dedicated specs lower them)
env.ARGON2_MEMORY_KIB = '1024';
env.ARGON2_TIME_COST = '1';
env.THROTTLE_LIMIT = '100000';
env.THROTTLE_AUTH_LIMIT = '100000';
env.THROTTLE_SENSITIVE_LIMIT = '100000';
env.THROTTLE_EVENTS_LIMIT = '100000';
env.LOGIN_MAX_FAILED_ATTEMPTS = '5';
env.MAINTENANCE_ENABLED = 'false';
env.MAIL_QUEUE_ENABLED = 'false';
env.PUSH_QUEUE_ENABLED = 'false';
env.ACCOUNT_DELETION_GRACE_DAYS = '14';
env.SWAGGER_ENABLED = 'true';
