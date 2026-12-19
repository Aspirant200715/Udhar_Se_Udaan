import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['src/__tests__/setup-env.ts'],
    // E2E suites run after these, one file at a time (vitest.e2e.config.ts).
    exclude: [...configDefaults.exclude, 'test/e2e/**'],
  },
});
