import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { flattenResults } from '@saral/engine';
import { MemorySecretStore, connect } from '@saral/metadata';
import { saveFile } from '@saral/model/node';
import { runTest } from '@saral/steps';
import { connectionFromEnv } from './env';

/**
 * M8 Salesforce API steps against the Dev org: Apex Execute (captured USER_DEBUG line), Bulk
 * Load insert + delete, Salesforce Read / Update, Convert Lead, Register Cleanup, List Compare,
 * Read File, and automatic cleanup when the test ends. Approval runs only when the org has an
 * active approval process for Lead (the fixture Saral_Lead_Approval takes companies starting with "Saral Approval"; skipped when the org has none).
 */
const conn = connectionFromEnv();

test('M8 API steps: Apex log, Bulk Load, Convert Lead, cleanup registry', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(600_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api } = await connect(admin, secrets);
  const tag = `T${Date.now().toString(36)}`;
  const root = await mkdtemp(join(tmpdir(), 'saral-m8api-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  await writeFile(join(root, 'data', 'expected.txt'), `M8 Bulk A ${tag}\n`);

  // A Lead made outside the test (as if through the UI): Register Cleanup deletes it.
  const outside = await api
    .sobject('Lead')
    .create({ LastName: `M8 Outside ${tag}`, Company: 'M8 Co' });
  if (!outside.success) throw new Error('could not create the outside Lead');
  const approval = await api.query<{ Id: string }>(
    "SELECT Id FROM ProcessDefinition WHERE TableEnumOrId = 'Lead' AND State = 'Active' LIMIT 1",
  );
  const bulkLeads = ['A', 'B', 'C'].map((x) => ({
    LastName: `M8 Bulk ${x} ${tag}`,
    Company: `M8 Bulk Co ${tag}`,
  }));
  const rel = 'tests/m8/ApiSteps.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_m8api',
    name: 'API steps',
    parameters: { RunTag: tag, OutsideId: outside.id },
    steps: [
      {
        id: 's_a01',
        type: 'sf.apexExecute',
        connection: 'AdminDev',
        code: "System.debug('M8 apex ' + '{RunTag}');",
        options: { saveTo: 'apex' },
      },
      {
        id: 's_a02',
        type: 'assert',
        actual: '{apex.log}',
        op: 'contains',
        expected: 'M8 apex {RunTag}',
      },
      {
        id: 's_a03',
        type: 'sf.bulk',
        connection: 'AdminDev',
        object: 'Lead',
        operation: 'insert',
        records: '{bulkLeads}',
        options: { saveTo: 'bulk' },
      },
      { id: 's_a04', type: 'assert', actual: '{Count(bulk.ids)}', op: 'equals', expected: '3' },
      {
        id: 's_a05',
        type: 'sf.query',
        connection: 'AdminDev',
        soql: "SELECT LastName FROM Lead WHERE Company = 'M8 Bulk Co {RunTag}' ORDER BY LastName",
        options: { saveTo: 'bulkRows' },
      },
      { id: 's_a06', type: 'readFile', source: 'data/expected.txt', options: { saveTo: 'first' } },
      {
        id: 's_a06b',
        type: 'assert',
        actual: '{StringTrim(first)}',
        op: 'equals',
        expected: '{bulkRows.0.LastName}',
      },
      {
        id: 's_a07',
        type: 'listCompare',
        expected: '{expectedRows}',
        actual: '{bulkRows}',
        mode: 'match',
        keyColumns: ['LastName'],
      },
      {
        id: 's_a08',
        type: 'sf.bulk',
        connection: 'AdminDev',
        object: 'Lead',
        operation: 'delete',
        records: '{bulk.ids}',
      },
      {
        id: 's_a09',
        type: 'sf.create',
        connection: 'AdminDev',
        object: 'Lead',
        fields: { LastName: 'M8 Convert {RunTag}', Company: 'Saral Approval M8 {RunTag}' },
        options: { saveTo: 'leadId' },
      },
      {
        id: 's_a10',
        type: 'sf.update',
        connection: 'AdminDev',
        object: 'Lead',
        recordId: '{leadId}',
        fields: { Status: 'Working - Contacted' },
      },
      {
        id: 's_a11',
        type: 'sf.read',
        connection: 'AdminDev',
        object: 'Lead',
        recordId: '{leadId}',
        expect: { Status: 'Working - Contacted' },
      },
      ...(approval.totalSize
        ? [
            {
              id: 's_a12',
              type: 'sf.approval',
              connection: 'AdminDev',
              action: 'submit',
              recordId: '{leadId}',
            },
            // A Lead pending approval cannot be converted: approve it first.
            {
              id: 's_a12b',
              type: 'sf.approval',
              connection: 'AdminDev',
              action: 'approve',
              recordId: '{leadId}',
            },
          ]
        : []),
      {
        id: 's_a13',
        type: 'sf.convertLead',
        connection: 'AdminDev',
        leadId: '{leadId}',
        options: { saveTo: 'converted' },
      },
      {
        id: 's_a14',
        type: 'sf.read',
        connection: 'AdminDev',
        object: 'Account',
        recordId: '{converted.accountId}',
        expect: { Name: 'Saral Approval M8 {RunTag}' },
      },
      { id: 's_a15', type: 'sf.registerCleanup', connection: 'AdminDev', ids: '{OutsideId}' },
    ],
  });
  try {
    const result = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: true,
      outDir: join(root, 'results'),
      variables: {
        env: {
          bulkLeads,
          expectedRows: bulkLeads.map((l) => ({ LastName: l.LastName })).reverse(),
        },
      },
    });
    const steps = flattenResults(result.steps);
    expect(
      steps.filter((s) => s.status === 'failed').map((s) => `${s.id}: ${s.error?.message}`),
    ).toEqual([]);
    const converted = steps.find((s) => s.id === 's_a13')?.output as { accountId: string };
    expect(converted.accountId).toMatch(/^001/);
    // Cleanup: the created Lead's conversion records, the Lead and the outside Lead are gone.
    const gone = async (soql: string) => (await api.query(soql)).totalSize;
    expect(await gone(`SELECT Id FROM Account WHERE Id = '${converted.accountId}'`)).toBe(0);
    expect(await gone(`SELECT Id FROM Lead WHERE Id = '${outside.id}'`)).toBe(0);
    expect(await gone(`SELECT Id FROM Lead WHERE LastName LIKE '% ${tag}'`)).toBe(0);
    if (!approval.totalSize)
      test.info().annotations.push({
        type: 'skip',
        description: 'Approval: no active Lead approval process in the org',
      });
  } finally {
    const left = await api.query<{ Id: string }>(
      `SELECT Id FROM Lead WHERE LastName LIKE '% ${tag}' AND IsConverted = false`,
    );
    if (left.totalSize) await api.sobject('Lead').destroy(left.records.map((r) => r.Id));
    const accts = await api.query<{ Id: string }>(
      `SELECT Id FROM Account WHERE Name = 'Saral Approval M8 ${tag}'`,
    );
    if (accts.totalSize) await api.sobject('Account').destroy(accts.records.map((r) => r.Id));
  }
});
