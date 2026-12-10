import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { flattenResults, type TestResult } from '@saral/engine';
import { MemorySecretStore, connect } from '@saral/metadata';
import { BrowserNameSchema } from '@saral/model';
import { runTest } from '@saral/steps';
import { connectionFromEnv } from './env';

/**
 * M5: the sample "Create Lead" YAML test runs end-to-end through the engine against the Dev org:
 * navigate, fill, save, assert on the record page and via API, delete.
 */
const conn = connectionFromEnv();
const TEST = 'fixtures/sample-project/tests/lead/CreateLead.test.yaml';
/** F159: the Lead test runs in each browser (comma list; default all four, headless unless SARAL_E2E_HEADED=1). */
const BROWSERS = (process.env['SARAL_E2E_BROWSERS'] ?? 'chromium,chrome,edge,firefox')
  .split(',')
  .map((b) => BrowserNameSchema.parse(b.trim()));

for (const browserName of BROWSERS)
  test(`sample Create Lead YAML runs end-to-end (${browserName})`, async () => {
    const info = test.info();
    test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
    if (typeof conn === 'string') return;
    test.setTimeout(300_000);
    const secrets = new MemorySecretStore();
    const out = await mkdtemp(join(tmpdir(), 'saral-m5-'));
    let result: TestResult | undefined;
    try {
      result = await runTest(TEST, 'dev', {
        secrets,
        connections: { AdminDev: { ...conn, name: 'AdminDev' } },
        headless: process.env['SARAL_E2E_HEADED'] !== '1',
        browserName,
        outDir: out,
      });
    } finally {
      // Clean up if the run failed after the save but before the delete step.
      const id = result?.variables['leadId'];
      if (typeof id === 'string' && result?.status !== 'passed') {
        const { conn: api } = await connect(conn, secrets);
        await api
          .sobject('Lead')
          .destroy(id)
          .catch(() => undefined);
      }
    }
    await info.attach('result.json', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json',
    });
    const steps = flattenResults(result.steps);
    const failures = steps
      .filter((s) => s.status === 'failed')
      .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);
    expect(failures).toEqual([]);
    expect(result.status).toBe('passed');
    expect(steps.map((s) => s.id)).toContain('s_9b06');
    expect(result.variables['leadId']).toMatch(/^00Q[a-zA-Z0-9]{12,15}$/);
    // Screenshot requested on the Save step.
    const save = steps.find((s) => s.id === 's_7f2e');
    expect(save?.screenshots).toHaveLength(1);
    for (const p of save?.screenshots ?? [])
      await info.attach('after-save.png', { path: p, contentType: 'image/png' });
    // Gone from the org.
    const { conn: api } = await connect(conn, secrets);
    const left = await api.query(
      `SELECT Id FROM Lead WHERE Id = '${String(result.variables['leadId'])}'`,
    );
    expect(left.totalSize).toBe(0);
    console.log(
      steps
        .map((s) => `${s.status.padEnd(7)} ${String(s.durationMs).padStart(6)} ms  ${s.label}`)
        .join('\n'),
    );
  });
