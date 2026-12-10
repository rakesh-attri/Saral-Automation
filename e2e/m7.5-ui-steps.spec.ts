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
 * F085 asserts: validation message, picklist options (against the Metadata Cache), focused.
 * F086 Page Message: the page error after a failed save, the toast after a good one.
 * F075 UI Window: a link opens a new tab → newest, assert a field there, close, back to main.
 */
const conn = connectionFromEnv();

test('Lead form asserts, page messages and windows', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(420_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api, session } = await connect(admin, secrets);
  const tag = Date.now().toString(36);
  const b = await api.sobject('Lead').create({ LastName: `Target ${tag}`, Company: 'Window Co' });
  if (!b.success) throw new Error('could not create Lead B');
  const a = await api.sobject('Lead').create({
    LastName: `Opener ${tag}`,
    Company: 'Opener Co',
    // Lightning follows links to its own domains in the same tab; the file domain opens a new one.
    Website: `${session.instanceUrl.replace('.my.salesforce.com', '.file.force.com')}/${b.id}`,
  });
  if (!a.success) throw new Error('could not create Lead A');
  const ids = [a.id, b.id];

  const root = await mkdtemp(join(tmpdir(), 'saral-m75ui-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  const field = (id: string, name: string, extra: object) => ({
    id,
    type: 'ui.action',
    target: { kind: 'sfField', object: 'Lead', field: name },
    ...extra,
  });
  const onRecord = (id: string, recordId: string, steps: object[], navigate?: string) => ({
    id,
    type: 'ui.pageContext',
    connection: 'AdminDev',
    ...(navigate ? { navigate } : {}),
    page: { kind: 'sfRecord', object: 'Lead', mode: 'view', recordId },
    steps,
  });
  const rel = 'tests/lead/UiSteps.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_m75ui',
    name: 'UI steps',
    parameters: { aId: a.id, bId: b.id, tag },
    onError: 'continue',
    steps: [
      { id: 's_u01', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_u02',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'new', object: 'Lead' },
      },
      {
        id: 's_u03',
        type: 'ui.pageContext',
        connection: 'AdminDev',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
        steps: [
          // F085: Lead Status offers exactly the cached picklist values.
          field('s_u04', 'Status', { interaction: 'assertState', attribute: 'picklistOptions' }),
          field('s_u05', 'Company', {
            interaction: 'set',
            value: { type: 'text', expr: 'Asserts {tag}' },
          }),
          field('s_u06', 'Company', { interaction: 'assertState', attribute: 'focused' }),
          // Save with LastName empty: the save fails (expected), the asserts after it pass.
          {
            id: 's_u07',
            type: 'ui.action',
            target: { kind: 'sfButton', object: 'Lead', name: 'SaveEdit' },
            interaction: 'click',
            options: { continueOnFail: true },
            waits: { timeoutMs: 20000 },
          },
          field('s_u08', 'LastName', {
            interaction: 'assertState',
            attribute: 'validationMessage',
            assertion: { op: 'notEmpty' },
          }),
          { id: 's_u09', type: 'ui.pageMessage', source: 'pageError', op: 'notEmpty' },
          field('s_u10', 'LastName', {
            interaction: 'set',
            value: { type: 'text', expr: 'Saved {tag}' },
          }),
          {
            id: 's_u11',
            type: 'ui.action',
            target: { kind: 'sfButton', object: 'Lead', name: 'SaveEdit' },
            interaction: 'click',
            options: { saveTo: 'savedId' },
          },
        ],
      },
      // F086: the toast after the good save.
      { id: 's_u12', type: 'ui.pageMessage', expected: 'was created', dismiss: true },
      // F075: Lead A's Website opens Lead B in a new tab.
      {
        id: 's_u13',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'record', object: 'Lead', recordId: '{aId}' },
      },
      onRecord('s_u14', '{aId}', [field('s_u15', 'Website', { interaction: 'click' })]),
      { id: 's_u16', type: 'ui.window', action: 'newest' },
      // The new window opens Lead B (it may land on the file domain first: open the record).
      onRecord(
        's_u17',
        '{bId}',
        [
          field('s_u18', 'Company', {
            interaction: 'assert',
            assertion: { op: 'equals', expected: 'Window Co' },
          }),
        ],
        'ifUrlDiffers',
      ),
      { id: 's_u19', type: 'ui.window', action: 'close' },
      onRecord('s_u20', '{aId}', [
        field('s_u21', 'Company', {
          interaction: 'assert',
          assertion: { op: 'equals', expected: 'Opener Co' },
        }),
      ]),
    ],
  });

  try {
    const r = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: await mkdtemp(join(tmpdir(), 'saral-m75ui-run-')),
    });
    const saved = r.variables['savedId'];
    if (typeof saved === 'string') ids.push(saved);
    const all = flattenResults(r.steps);
    const failures = all
      .filter((s) => s.status === 'failed' && s.type !== 'ui.pageContext')
      .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);
    // Only the deliberate empty-LastName save fails.
    expect(failures).toEqual([expect.stringMatching(/^s_u07 /)]);
    const out = (id: string) => all.find((s) => s.id === id)?.output;
    expect(String(out('s_u08'))).not.toBe('');
    expect(String(out('s_u12'))).toContain('was created');
    expect(all.find((s) => s.id === 's_u16')?.status).toBe('passed');
    expect(all.find((s) => s.id === 's_u21')?.status).toBe('passed');
  } finally {
    for (const id of ids)
      await api
        .sobject('Lead')
        .destroy(id)
        .catch(() => undefined);
  }
});
