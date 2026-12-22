/** Unit tests: `*.spec.ts` next to the code (no database / Redis required unless a spec says so). */
/** @type {import('jest').Config} */
module.exports = {
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.jest.json', diagnostics: false }],
    // ESM-only dependencies (NestJS 12, ...) on Node < 24.9; see test/esm-dependency-transform.js
    '^.+\\.m?js$': '<rootDir>/../test/esm-dependency-transform.js',
  },
  transformIgnorePatterns: [],
  moduleNameMapper: {
    '^@nova/shared-contracts$': '<rootDir>/../../../packages/shared-contracts/src/index.ts',
    '^@nova/storage$': '<rootDir>/../../../packages/storage/src/index.ts',
  },
  setupFiles: ['<rootDir>/../test/setup-unit-env.ts'],
  testEnvironment: 'node',
  clearMocks: true,
  collectCoverageFrom: ['**/*.ts', '!generated/**', '!**/*.spec.ts', '!main.ts'],
};
