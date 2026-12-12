import { defineConfig } from 'vitest/config';

// Integration project: tests that drive a real browser (`*.int.test.ts`) against local fixtures.
// One file at a time, so Chromium launches never compete for the machine. `pnpm test:integration`.
export default defineConfig({
  test: {
    name: 'integration',
    environment: 'node',
    include: ['packages/*/src/**/*.int.test.ts', 'apps/*/main/**/*.int.test.ts'],
    maxWorkers: 1,
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
