export async function register() {
  // Fail fast on a missing/weak ADMIN_SESSION_SECRET instead of at the first login.
  if (
    process.env.NEXT_RUNTIME === 'nodejs' &&
    process.env.NEXT_PHASE !== 'phase-production-build'
  ) {
    const { getEnv } = await import('./lib/env');
    getEnv();
  }
}
