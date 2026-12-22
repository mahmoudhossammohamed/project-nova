/** End-to-end tests: real PostgreSQL (`nova_api_test`) + Redis (DB 2). Run with `npm run test:e2e`. */
/** @type {import('jest').Config} */
module.exports = {
  rootDir: '..',
  roots: ['<rootDir>/test', '<rootDir>/src'],
  testRegex: '.*\\.e2e-spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.jest.json', diagnostics: false }],
    // ESM-only dependencies (NestJS 12, ...) on Node < 24.9; see test/esm-dependency-transform.js
    '^.+\\.m?js$': '<rootDir>/test/esm-dependency-transform.js',
  },
  transformIgnorePatterns: [],
  moduleNameMapper: {
    '^@nova/shared-contracts$': '<rootDir>/../../packages/shared-contracts/src/index.ts',
    '^@nova/storage$': '<rootDir>/../../packages/storage/src/index.ts',
  },
  globalSetup: '<rootDir>/test/global-setup.js',
  setupFiles: ['<rootDir>/test/setup-e2e-env.ts'],
  testEnvironment: 'node',
  testTimeout: 30000,
  maxWorkers: 1,
  // One worker keeps suites serial against the shared database; recycle it between suites once it
  // grows past this, since each suite loads a full Nest application graph into a fresh module registry.
  workerIdleMemoryLimit: '1GB',
};
