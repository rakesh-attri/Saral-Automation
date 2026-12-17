import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { flattenResults, type StepResult } from '@saral/engine';
import { MemorySecretStore } from '@saral/metadata';
import { createProject, saveFile } from '@saral/model/node';
import { runTest } from '@saral/steps';
import { VARIANTS, deploy } from '../scripts/lib/deploy.mjs';
import { connectionFromEnv } from './env';

/**
 * M13a: Check Page Layout passes on the New Lead form against the page layout in the Metadata
 * Cache and against a captured Layout baseline; after the fixture layout moves Phone to
 * "Additional Information" the baseline check fails with that move, while the metadata check
 * (both sides changed) still passes. The Developer Edition app shows the Lead page layout (the
 * Sales app uses a Dynamic Forms page). The second test checks the Sales app's Dynamic Forms page
 * (Lightning record page Lead_Dynamic_Forms) against its metadata, before and after Phone moves.
 */
const conn = connectionFromEnv();
const alias = process.env['SARAL_SF_CLI_ALIAS'];
const BASELINE = 'layouts/Lead.layout.yaml';

const step = (id: string, extra: object) => ({ id, ...extra });
const testFile = (name: string, inner: object[], app = 'devedapp__Developer_Edition') => ({
  id: `t_${name.toLowerCase()}`,
  name,
  steps: [
    step('s_c', { type: 'ui.connect', connection: 'Dev' }),
    step('s_a', {
      type: 'ui.navigate',
      connection: 'Dev',
      to: { kind: 'app', app },
    }),
    step('s_n', { type: 'ui.navigate', connection: 'Dev', to: { kind: 'new', object: 'Lead' } }),
    step('s_p', {
      type: 'ui.pageContext',
      connection: 'Dev',
      page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
      steps: inner,
    }),
  ],
});

test.describe.configure({ mode: 'serial' });
test.skip(typeof conn === 'string' || !alias, 'Layout e2e needs SARAL_SF_CLI_ALIAS');

test('Check Page Layout on Lead passes, then fails after a fixture layout change', async () => {
  if (typeof conn === 'string') return;
  test.setTimeout(900_000);
  const root = await mkdtemp(join(tmpdir(), 'saral-m13a-layout-'));
  await createProject(root, 'Layout');
  const run = async (rel: string) => {
    const r = await runTest(join(root, rel), null, {
      projectRoot: root,
      secrets: new MemorySecretStore(),
      connections: { Dev: { ...conn, name: 'Dev' } },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: join(root, 'results', rel.replace(/\W+/g, '-')),
    });
    const byId = new Map<string, StepResult>(flattenResults(r.steps).map((s) => [s.id, s]));
    return { r, byId };
  };

  await saveFile(
    root,
    'tests/Capture.test.yaml',
    'test',
    testFile('Capture', [
      step('s_meta', { type: 'ui.checkLayout', source: 'metadata' }),
      step('s_cap', { type: 'ui.captureLayout', file: BASELINE }),
      step('s_file', { type: 'ui.checkLayout', source: 'file', file: BASELINE }),
    ]),
  );
  const first = await run('tests/Capture.test.yaml');
  for (const id of ['s_meta', 's_cap', 's_file'])
    expect(first.byId.get(id)?.error?.message, id).toBeUndefined();
  expect(first.r.status).toBe('passed');
  const baseline = await readFile(join(root, BASELINE), 'utf8');
  expect(baseline).toContain('heading: Lead Information');
  expect(baseline).toContain('field: Phone');

  const variant = VARIANTS['move-field']();
  try {
    deploy(variant.files, 'move-field');
    // The cached page layout is from before the change: read it again.
    await rm(join(root, '.saral', 'cache'), { recursive: true, force: true });
    await saveFile(
      root,
      'tests/Check.test.yaml',
      'test',
      testFile('Check', [
        step('s_file', {
          type: 'ui.checkLayout',
          source: 'file',
          file: BASELINE,
          options: { continueOnFail: true },
        }),
        step('s_meta', { type: 'ui.checkLayout', source: 'metadata' }),
      ]),
    );
    const after = await run('tests/Check.test.yaml');
    const fileCheck = after.byId.get('s_file');
    expect(fileCheck?.status).toBe('failed');
    expect(fileCheck?.error?.message).toMatch(
      /Field Phone is in section "Additional Information", expected "Lead Information"/,
    );
    expect(after.byId.get('s_meta')?.error?.message).toBeUndefined();
    expect(after.byId.get('s_meta')?.status).toBe('passed');
  } finally {
    deploy(variant.restore, 'move-field restore');
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Check Page Layout on the Sales app Dynamic Forms Lead page against metadata', async () => {
  if (typeof conn === 'string') return;
  test.setTimeout(900_000);
  const root = await mkdtemp(join(tmpdir(), 'saral-m13a-df-'));
  await createProject(root, 'Layout DF');
  const run = async (rel: string) => {
    const r = await runTest(join(root, rel), null, {
      projectRoot: root,
      secrets: new MemorySecretStore(),
      connections: { Dev: { ...conn, name: 'Dev' } },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: join(root, 'results', rel.replace(/\W+/g, '-')),
    });
    const byId = new Map<string, StepResult>(flattenResults(r.steps).map((s) => [s.id, s]));
    return { r, byId };
  };
  const DF_BASELINE = 'layouts/LeadDF.layout.yaml';
  await saveFile(
    root,
    'tests/DF.test.yaml',
    'test',
    testFile(
      'DF',
      [
        step('s_meta', { type: 'ui.checkLayout', source: 'metadata' }),
        step('s_cap', { type: 'ui.captureLayout', file: DF_BASELINE }),
      ],
      'LightningSales',
    ),
  );
  const first = await run('tests/DF.test.yaml');
  const meta = first.byId.get('s_meta');
  expect(meta?.error?.message).toBeUndefined();
  expect(meta?.logs.join('\n')).toContain(
    'Comparing with the Lightning page Lead_Dynamic_Forms (from the page)',
  );
  expect(meta?.logs.join('\n')).toMatch(
    /Page layout matches the Lightning page Lead_Dynamic_Forms/,
  );
  expect(first.r.status).toBe('passed');

  const variant = VARIANTS['df-move-field']();
  try {
    deploy(variant.files, 'df-move-field');
    await rm(join(root, '.saral', 'cache'), { recursive: true, force: true });
    await saveFile(
      root,
      'tests/DFCheck.test.yaml',
      'test',
      testFile(
        'DFCheck',
        [
          step('s_file', {
            type: 'ui.checkLayout',
            source: 'file',
            file: DF_BASELINE,
            options: { continueOnFail: true },
          }),
          step('s_meta', { type: 'ui.checkLayout', source: 'metadata' }),
        ],
        'LightningSales',
      ),
    );
    const after = await run('tests/DFCheck.test.yaml');
    expect(after.byId.get('s_file')?.error?.message).toMatch(
      /Field Phone is in section "More Details", expected "Lead Details"/,
    );
    expect(after.byId.get('s_meta')?.error?.message).toBeUndefined();
    expect(after.byId.get('s_meta')?.status).toBe('passed');
  } finally {
    deploy(variant.restore, 'df-move-field restore');
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
});
