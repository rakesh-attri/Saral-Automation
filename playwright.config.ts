import { defineConfig } from '@playwright/test';

/**
 * Two projects:
 * - `org`: specs that drive the saral-dev org in a browser (Studio, Saral Recorder, Engine runs,
 *   CLI runs). They share one org, and parallel browser sessions there time out, so they run
 *   one at a time (`workers: 1`, also across files).
 * - `local`: specs that open no org browser (metadata over the API only). They run in parallel.
 * Add a new spec to `LOCAL` only when it opens no browser on the org.
 */
const LOCAL = ['e2e/m3-metadata.spec.ts'];

export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results',
  projects: [
    {
      name: 'org',
      testMatch: ['e2e/**/*.spec.ts', 'fixtures/robustness/**/*.spec.ts'],
      testIgnore: LOCAL,
      workers: 1,
    },
    {
      name: 'local',
      testMatch: LOCAL,
      fullyParallel: true,
    },
  ],
});
