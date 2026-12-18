import { defineConfig } from '@playwright/test';

/**
 * Records the Quick start walkthrough video (not part of `pnpm e2e`: the root config only
 * matches `e2e/**` and `fixtures/robustness/**`). Run from the repo root:
 *
 *   pnpm --filter @saral/studio build
 *   SARAL_SF_CLI_ALIAS=saral-dev npx playwright test -c scripts/video/playwright.config.ts
 *   node scripts/video/compose.mjs
 */
export default defineConfig({
  testDir: '.',
  testMatch: ['*.video.ts'],
  timeout: 1_800_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  outputDir: '../../test-results/video',
});
