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
 * F091 console apps (Sales Console): an Account in a workspace tab and its Contact in a sub-tab;
 * set a field in each (Console tab primary / subtab on the UI Page Contexts), go back to the
 * primary tab, then Close Console Tabs leaves a clean workspace.
 */
const conn = connectionFromEnv();

test('Sales Console: primary tab and sub-tab, then close all tabs', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(420_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api } = await connect(admin, secrets);
  const tag = Date.now().toString(36);
  const acc = await api.sobject('Account').create({ Name: `Console ${tag}` });
  const con = await api
    .sobject('Contact')
    .create({ LastName: `Console ${tag}`, AccountId: acc.id });
  if (!acc.success || !con.success) throw new Error('could not create the records');

  const root = await mkdtemp(join(tmpdir(), 'saral-console-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  const page = (object: string, mode: string, consoleTab?: string) => ({
    kind: 'sfRecord',
    object,
    mode,
    ...(consoleTab ? { consoleTab } : {}),
  });
  const pc = (id: string, p: object, steps: object[]) => ({
    id,
    type: 'ui.pageContext',
    connection: 'AdminDev',
    page: p,
    steps,
  });
  const button = (id: string, object: string, name: string) => ({
    id,
    type: 'ui.action',
    target: { kind: 'sfButton', object, name },
    interaction: 'click',
  });
  const set = (id: string, object: string, field: string, expr: string) => ({
    id,
    type: 'ui.action',
    target: { kind: 'sfField', object, field },
    interaction: 'set',
    value: { type: 'text', expr },
  });
  const ws = encodeURIComponent(`/lightning/r/Account/${acc.id}/view`);
  const rel = 'tests/console/Console.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_console',
    name: 'Console',
    steps: [
      { id: 's_c01', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_c02',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'app', app: 'standard__LightningSalesConsole' },
        // A console app's first load is slow.
        waits: { timeoutMs: 120000 },
      },
      { id: 's_c03', type: 'ui.closeTabs', connection: 'AdminDev' },
      {
        id: 's_c04',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'record', object: 'Account', recordId: acc.id },
      },
      pc('s_c05', page('Account', 'view', 'primary'), [button('s_c06', 'Account', 'Edit')]),
      pc('s_c07', page('Account', 'edit'), [
        set('s_c08', 'Account', 'AccountNumber', 'CON-{UniqueId()}'),
        button('s_c09', 'Account', 'SaveEdit'),
      ]),
      // The Contact as a sub-tab of the Account's workspace tab.
      {
        id: 's_c10',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'url', url: `/lightning/r/Contact/${con.id}/view?ws=${ws}` },
      },
      pc('s_c11', page('Contact', 'view', 'subtab'), [button('s_c12', 'Contact', 'Edit')]),
      pc('s_c13', page('Contact', 'edit'), [
        set('s_c14', 'Contact', 'Title', 'Console Title'),
        button('s_c15', 'Contact', 'SaveEdit'),
      ]),
      // Back to the primary tab: the Account's own record.
      pc('s_c16', page('Account', 'view', 'primary'), [
        {
          id: 's_c17',
          type: 'ui.action',
          // Not a highlights-panel field: the value shows once, in Details.
          target: { kind: 'sfField', object: 'Account', field: 'AccountNumber' },
          interaction: 'assert',
          assertion: { op: 'matches', expected: '^CON-' },
        },
      ]),
      { id: 's_c18', type: 'ui.closeTabs', connection: 'AdminDev' },
    ],
  });

  try {
    const r = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: await mkdtemp(join(tmpdir(), 'saral-console-run-')),
    });
    const all = flattenResults(r.steps);
    const failures = all
      .filter((s) => s.status === 'failed')
      .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);
    expect(failures).toEqual([]);
    expect(all.find((s) => s.id === 's_c18')?.output).toBeGreaterThanOrEqual(1);
    const a = (await api.sobject('Account').retrieve(acc.id)) as { AccountNumber: string };
    const c = (await api.sobject('Contact').retrieve(con.id)) as { Title: string };
    expect(a.AccountNumber).toMatch(/^CON-/);
    expect(c.Title).toBe('Console Title');
  } finally {
    await api
      .sobject('Contact')
      .destroy(con.id)
      .catch(() => undefined);
    await api
      .sobject('Account')
      .destroy(acc.id)
      .catch(() => undefined);
  }
});
