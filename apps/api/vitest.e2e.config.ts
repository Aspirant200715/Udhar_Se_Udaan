import { defineConfig } from 'vitest/config';

// End-to-end suites (#15): one file at a time against a migrated database, after the unit/API suites.
// They reset the demo data and check global consistency, so they must not share the DB with other files.
export default defineConfig({
  test: {
    include: ['test/e2e/**/*.test.ts'],
    setupFiles: ['src/__tests__/setup-env.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
