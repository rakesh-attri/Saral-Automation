import { execFile, execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { RunReport } from '@saral/engine';
import { connectionFromEnv } from './env';

/**
 * M11: the sample regression plan runs through the built `saral` CLI with 2 workers against the
 * Dev org (sf CLI alias, or OAuth JWT through `--connection-env`); exit code 0, HTML / JUnit /
 * JSON reports, both tests passed and the data-driven test's rows shared across the workers.
 */
const conn = connectionFromEnv();
const browser = process.env['SARAL_BROWSER'] ?? 'chromium';
const CLI = resolve('packages/cli/dist/saral.mjs');

test('saral run --plan regression with 2 workers (CLI, M11)', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  test.setTimeout(600_000);
  execFileSync(process.execPath, ['build.mjs'], { cwd: resolve('packages/cli') });
  const root = await mkdtemp(join(tmpdir(), 'saral-m11-ci-'));
  await cp('fixtures/sample-project', root, {
    recursive: true,
    filter: (src) => !/[\\/](\.saral|results)([\\/]|$)/.test(src),
  });
  const out = join(root, 'results', 'ci');
  const jwt = !process.env['SARAL_SF_CLI_ALIAS'];
  const args = [
    CLI,
    'run',
    '--plan',
    'regression',
    '--browser',
    browser,
    '--headless',
    '--workers',
    '2',
    '--report',
    'html,junit,json',
    '--out',
    out,
    '--project',
    root,
    ...(jwt ? ['--connection-env', 'AdminDev'] : []),
  ];
  const { code, stdout } = await new Promise<{ code: number; stdout: string }>((done) => {
    execFile(process.execPath, args, { env: process.env, maxBuffer: 10 * 1024 * 1024 }, (e, so) =>
      done({ code: e ? ((e as { code?: number }).code ?? 1) : 0, stdout: so }),
    );
  });
  try {
    expect(code, stdout).toBe(0);
    for (const f of ['report.html', 'junit.xml', 'report.json']) await stat(join(out, f));
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8')) as RunReport;
    expect(report.workers).toBe(2);
    expect(report.totals).toMatchObject({ tests: 2, passed: 2 });
    const rows = report.tests.find((t) => t.file?.endsWith('LeadRowsApi.test.yaml'));
    expect(rows?.rows?.map((r) => r.status)).toEqual(['passed', 'passed', 'passed', 'passed']);
    expect(await readFile(join(out, 'junit.xml'), 'utf8')).toMatch(/<testsuite[^>]*tests=/);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});
