import { cp, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { flattenResults, loadRows, type TestResult } from '@saral/engine';
import { MemorySecretStore, connect } from '@saral/metadata';
import { saveFile } from '@saral/model/node';
import { runTest } from '@saral/steps';
import { connectionFromEnv } from './env';

/**
 * M8 done-when: a Reusable test "Create Lead" with parameters, called from a data-driven test
 * reading 5 rows of fixtures/data/leads.xlsx (one browser for all rows, a result per row); then a
 * For Each over a SOQL result with If / Else if / Else, and a Finally that deletes every record.
 */
const conn = connectionFromEnv();

const failures = (r: TestResult) =>
  flattenResults(r.steps)
    .filter((s) => s.status === 'failed')
    .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);

test('M8 data-driven Create Lead (5 rows), For Each over SOQL with If, Finally cleanup', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(900_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api } = await connect(admin, secrets);
  const tag = `T${Date.now().toString(36)}`;
  const root = await mkdtemp(join(tmpdir(), 'saral-m8-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  await mkdir(join(root, 'data'), { recursive: true });
  await cp('fixtures/data/leads.xlsx', join(root, 'data', 'leads.xlsx'));
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);

  // Reusable test: Fill Fields from the Lead row (Company, Status mapped), LastName with the tag.
  await saveFile(root, 'tests/reusable/CreateLead.test.yaml', 'test', {
    id: 't_m8create',
    name: 'Create Lead',
    reusable: true,
    inputs: { Lead: { required: true }, Tag: { default: '' } },
    outputs: ['LeadId'],
    steps: [
      {
        id: 's_r01',
        type: 'ui.navigate',
        connection: 'AdminDev',
        to: { kind: 'new', object: 'Lead' },
      },
      {
        id: 's_r02',
        type: 'ui.pageContext',
        connection: 'AdminDev',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new', recordType: null },
        steps: [
          {
            id: 's_r03',
            type: 'ui.fillFields',
            row: '{Lead}',
            fields: { Company: 'Company', Status: 'Status' },
          },
          {
            id: 's_r04',
            type: 'ui.action',
            target: { kind: 'sfField', object: 'Lead', field: 'LastName', section: null },
            interaction: 'set',
            value: { type: 'text', expr: '{Lead.LastName} {Tag}' },
          },
          {
            id: 's_r05',
            type: 'ui.action',
            target: { kind: 'sfButton', object: 'Lead', name: 'SaveEdit' },
            interaction: 'click',
            options: { saveTo: 'LeadId', saveScope: 'reusable' },
          },
        ],
      },
    ],
  });

  // Data-driven test: one run per row, calling the Reusable test in the shared session.
  const createRel = 'tests/m8/LeadsFromData.test.yaml';
  await saveFile(root, createRel, 'test', {
    id: 't_m8data',
    name: 'Leads from data',
    parameters: { RunTag: tag },
    data: { file: 'data/leads.xlsx', sheet: 'Leads', range: 'A1:C6' },
    cleanup: 'off',
    steps: [
      { id: 's_d01', type: 'ui.connect', connection: 'AdminDev' },
      {
        id: 's_d02',
        type: 'callTest',
        test: 'tests/reusable/CreateLead.test.yaml',
        inputs: { Lead: '{DataRow}', Tag: '{RunTag}' },
        outputs: { LeadId: 'NewLeadId' },
      },
      {
        id: 's_d03',
        type: 'sf.read',
        connection: 'AdminDev',
        object: 'Lead',
        recordId: '{NewLeadId}',
        fields: ['LastName'],
        expect: { Company: '{Company}', Status: '{Status}' },
      },
      {
        id: 's_d04',
        type: 'writeExcel',
        file: 'results/created.xlsx',
        sheet: 'Created',
        rows: '{DataRow}',
        mode: 'append',
      },
    ],
  });

  // For Each over a SOQL result with If / Else if / Else; Finally deletes every tagged Lead.
  const processRel = 'tests/m8/ProcessLeads.test.yaml';
  const tagged = `FROM Lead WHERE LastName LIKE '% ${tag}'`;
  await saveFile(root, processRel, 'test', {
    id: 't_m8proc',
    name: 'Process tagged Leads',
    parameters: { RunTag: tag },
    steps: [
      { id: 's_p00', type: 'setValues', values: [{ name: 'others', expr: '' }] },
      {
        id: 's_p01',
        type: 'forEach',
        over: {
          kind: 'query',
          connection: 'AdminDev',
          soql: `SELECT Id, LastName, Status ${tagged} ORDER BY LastName`,
        },
        as: 'Lead',
        indexAs: 'i',
        steps: [
          {
            id: 's_p02',
            type: 'if',
            condition: '{Lead.Status = "Open - Not Contacted"}',
            steps: [
              {
                id: 's_p03',
                type: 'sf.update',
                connection: 'AdminDev',
                object: 'Lead',
                recordId: '{Lead.Id}',
                fields: { Status: 'Working - Contacted' },
              },
            ],
          },
          {
            id: 's_p04',
            type: 'elseIf',
            condition: '{Lead.Status = "Working - Contacted"}',
            steps: [
              {
                id: 's_p05',
                type: 'sf.read',
                connection: 'AdminDev',
                object: 'Lead',
                recordId: '{Lead.Id}',
                expect: { Status: 'Working - Contacted' },
              },
            ],
          },
          {
            id: 's_p06',
            type: 'else',
            steps: [
              {
                id: 's_p07',
                type: 'setValues',
                values: [{ name: 'others', expr: '{others}{Lead.LastName};' }],
              },
            ],
          },
        ],
      },
      {
        id: 's_p08',
        type: 'sf.query',
        connection: 'AdminDev',
        soql: `SELECT Id ${tagged} AND Status = 'Working - Contacted'`,
        options: { saveTo: 'working' },
      },
      { id: 's_p09', type: 'assert', actual: '{Count(working)}', op: 'equals', expected: '4' },
      {
        id: 's_p10',
        type: 'assert',
        actual: '{others}',
        op: 'equals',
        expected: `M8 Lead 5 ${tag};`,
      },
      {
        id: 's_p11',
        type: 'finally',
        steps: [
          {
            id: 's_p12',
            type: 'sf.query',
            connection: 'AdminDev',
            soql: `SELECT Id ${tagged}`,
            options: { saveTo: 'toDelete' },
          },
          {
            id: 's_p13',
            type: 'sf.delete',
            connection: 'AdminDev',
            object: 'Lead',
            ids: '{toDelete}',
          },
        ],
      },
    ],
  });

  const run = (rel: string) =>
    runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: join(root, 'results', rel.replace(/\W+/g, '-')),
    });
  try {
    const created = await run(createRel);
    expect(failures(created)).toEqual([]);
    expect(created.status).toBe('passed');
    expect(created.rows?.map((r) => [r.index, r.status])).toEqual([
      [1, 'passed'],
      [2, 'passed'],
      [3, 'passed'],
      [4, 'passed'],
      [5, 'passed'],
    ]);
    expect(created.rows?.map((r) => r.values['LastName'])).toEqual([
      'M8 Lead 1',
      'M8 Lead 2',
      'M8 Lead 3',
      'M8 Lead 4',
      'M8 Lead 5',
    ]);
    // Session shared: one browser for the five rows and the five calls.
    const launches = flattenResults(created.steps).flatMap((s) =>
      s.logs.filter((l) => l.startsWith('open browser for')),
    );
    expect(launches).toEqual(['open browser for AdminDev']);
    const written = await loadRows(root, { file: 'results/created.xlsx', sheet: 'Created' });
    expect(written.map((r) => r['Company'])).toEqual([
      'M8 Data One',
      'M8 Data Two',
      'M8 Data Three',
      'M8 Data Four',
      'M8 Data Five',
    ]);
    const before = await api.query<{ Id: string }>(`SELECT Id ${tagged}`);
    expect(before.totalSize).toBe(5);

    const processed = await run(processRel);
    expect(failures(processed)).toEqual([]);
    expect(processed.status).toBe('passed');
    const loop = flattenResults(processed.steps).find((s) => s.id === 's_p01');
    expect(loop?.children).toHaveLength(5);
    const branch = (id: string) =>
      flattenResults(processed.steps).filter((s) => s.id === id && s.status === 'passed').length;
    expect([branch('s_p02'), branch('s_p04'), branch('s_p06')]).toEqual([2, 2, 1]);
    const after = await api.query<{ Id: string }>(`SELECT Id ${tagged}`);
    expect(after.totalSize).toBe(0);
  } finally {
    const left = await api.query<{ Id: string }>(`SELECT Id ${tagged}`);
    if (left.totalSize) await api.sobject('Lead').destroy(left.records.map((r) => r.Id));
  }
});
