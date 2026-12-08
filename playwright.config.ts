import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: ['e2e/**/*.spec.ts', 'fixtures/robustness/**/*.spec.ts'],
  timeout: 120_000,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results',
});
