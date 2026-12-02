// Integration tests run against a throwaway PostgreSQL container (Docker must be running).
//   pnpm --filter @watchfloor/api test:integration
import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.integration.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
});
