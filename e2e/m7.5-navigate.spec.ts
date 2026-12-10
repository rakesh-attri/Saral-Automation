import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { flattenResults } from '@saral/engine';
import { MemorySecretStore, connect } from '@saral/metadata';
import { saveFile } from '@saral/model/node';
import { runTest } from '@saral/steps';
import { connectionFromEnv } from './env';

/**
 * F077 Navigate history: open a record, open the list, go back → the record page is showing.
 * F074 Page Context navigate: with ifUrlDiffers, a UI Page Context on the record already open
 * makes 0 navigations; on another page it navigates.
 */
const conn = connectionFromEnv();

test('Navigate back / refresh and Page Context navigate on a Lead', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(300_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api } = await connect(admin, secrets);
  const lead = await api
    .sobject('Lead')
    .create({ LastName: `Nav ${Date.now().toString(36)}`, Company: 'Navigate Co' });
  if (!lead.success) throw new Error('could not create the Lead');
  const leadId = lead.id;
  const root = await mkdtemp(join(tmpdir(), 'saral-nav-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  const onRecord = (id: string, navigate?: string) => ({
    id,
    type: 'ui.pageContext',
    connection: 'AdminDev',
    ...(navigate ? { navigate } : {}),
    page: { kind: 'sfRecord', object: 'Lead', mode: 'view', recordId: '{leadId}' },
    steps: [
      {
        id: `${id}a`,
        type: 'ui.action',
        target: { kind: 'sfField', object: 'Lead', field: 'Company' },
        interaction: 'assert',
        assertion: { op: 'equals', expected: 'Navigate Co' },
      },
    ],
  });
  const nav = (id: string, to: object) => ({ id, type: 'ui.navigate', connection: 'AdminDev', to });
  const rel = 'tests/lead/Navigate.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_nav',
    name: 'Navigate',
    parameters: { leadId },
    steps: [
      { id: 's_n01', type: 'ui.connect', connection: 'AdminDev' },
      nav('s_n02', { kind: 'record', object: 'Lead', recordId: '{leadId}' }),
      onRecord('s_n03', 'ifUrlDiffers'), // already on the record: no navigation
      nav('s_n04', { kind: 'list', object: 'Lead' }),
      nav('s_n05', { kind: 'back' }),
      onRecord('s_n06'), // back on the record page (checked, not opened)
      nav('s_n07', { kind: 'refresh' }),
      onRecord('s_n08'),
      nav('s_n09', { kind: 'objectHome', object: 'Lead' }),
      onRecord('s_n10', 'ifUrlDiffers'), // another page: navigates to the record
    ],
  });
  try {
    const result = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: join(root, 'results'),
    });
    const steps = flattenResults(result.steps);
    const failures = steps
      .filter((s) => s.status === 'failed')
      .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);
    expect(failures).toEqual([]);
    const gotos = (id: string) =>
      (steps.find((s) => s.id === id)?.logs ?? []).filter((l) => l.startsWith('goto ')).length;
    expect(gotos('s_n03')).toBe(0);
    expect(gotos('s_n10')).toBe(1);
    const back = steps.find((s) => s.id === 's_n05');
    expect(String(back?.output)).toContain(`/lightning/r/Lead/${leadId}/view`);
  } finally {
    await api
      .sobject('Lead')
      .destroy(leadId)
      .catch(() => undefined);
  }
});
