import { describe, expect, it } from 'vitest';
import { ConnectionSchema, EnvironmentSchema, TestCaseSchema, fieldDropTarget } from './index';
import { findUsages } from './usages';

const lead = (id: string, steps: unknown[], object = 'Lead') => ({
  id,
  type: 'ui.pageContext',
  connection: 'AdminDev',
  page: { kind: 'sfRecord', object, mode: 'new' },
  steps,
});
const set = (id: string, object: string, field: string) => ({
  id,
  type: 'ui.action',
  target: { kind: 'sfField', object, field },
  interaction: 'set',
  value: { type: 'text', expr: 'x' },
});

const A = TestCaseSchema.parse({
  id: 't_a',
  name: 'A',
  steps: [
    { id: 's_a1', type: 'ui.connect', connection: 'AdminDev' },
    lead('s_a2', [
      set('s_a3', 'Lead', 'Company'),
      set('s_a4', 'Lead', 'LastName'),
      {
        id: 's_a5',
        type: 'group',
        name: 'More',
        steps: [set('s_a6', 'lead', 'company')],
      },
    ]),
    {
      id: 's_a7',
      type: 'sf.create',
      connection: 'Api',
      object: 'Lead',
      fields: { Company: 'Acme', LastName: 'X' },
    },
    {
      id: 's_a8',
      type: 'sf.query',
      connection: 'Api',
      soql: 'SELECT Id, Company FROM Lead WHERE Company != null',
    },
    {
      id: 's_a9',
      type: 'sf.query',
      connection: 'Api',
      soql: 'SELECT Id, Account.Company__c FROM Contact',
    },
  ],
});
const B = TestCaseSchema.parse({
  id: 't_b',
  name: 'B',
  steps: [lead('s_b1', [set('s_b2', 'Account', 'Company')], 'Account')],
});

describe('Find Usages', () => {
  it('lists every step that references a field, in file and tree order, ignoring case', () => {
    const u = findUsages(
      { tests: { 'tests/b.test.yaml': B, 'tests/a.test.yaml': A } },
      { kind: 'field', object: 'Lead', field: 'Company' },
    );
    expect(u.map((x) => [x.path, x.stepId, x.what])).toEqual([
      ['tests/a.test.yaml', 's_a3', 'set Lead.Company'],
      ['tests/a.test.yaml', 's_a6', 'set lead.company'],
      ['tests/a.test.yaml', 's_a7', 'sf.create Lead (Company)'],
      ['tests/a.test.yaml', 's_a8', 'sf.query on Lead'],
    ]);
    expect(u[1]?.trail).toEqual(['UI Page Context · Lead · new', 'Group · More']);
    expect(
      findUsages(
        { tests: { 'a.test.yaml': A } },
        { kind: 'field', object: 'Lead', field: 'Title' },
      ),
    ).toEqual([]);
  });

  it('lists steps, Run as user connections and environments that use a connection', () => {
    const u = findUsages(
      {
        tests: { 'tests/a.test.yaml': A, 'tests/b.test.yaml': B },
        connections: {
          'connections/AsSales.yaml': ConnectionSchema.parse({
            name: 'AsSales',
            auth: 'runAs',
            runAs: { via: 'AdminDev', user: 'sales@acme.dev' },
          }),
        },
        environments: {
          'environments/uat.yaml': EnvironmentSchema.parse({
            name: 'uat',
            connections: { Main: 'AdminDev' },
            overrides: { AdminDev: { username: 'u@x' }, AsSales: { runAs: { via: 'AdminDev' } } },
          }),
        },
      },
      { kind: 'connection', name: 'admindev' },
    );
    expect(u.map((x) => [x.path, x.stepId, x.what])).toEqual([
      ['tests/a.test.yaml', 's_a1', 'ui.connect'],
      ['tests/a.test.yaml', 's_a2', 'ui.pageContext'],
      ['tests/b.test.yaml', 's_b1', 'ui.pageContext'],
      ['connections/AsSales.yaml', null, 'Run as user via AdminDev'],
      ['environments/uat.yaml', null, 'environment alias Main'],
      ['environments/uat.yaml', null, 'Environment override'],
      ['environments/uat.yaml', null, 'Environment override of AsSales (via)'],
    ]);
  });
});

describe('Field drop target', () => {
  it('goes into a UI Page Context for the same object, else explains', () => {
    expect(fieldDropTarget(A, 'Lead', { refId: 's_a2', position: 'before' })).toEqual({
      to: { refId: 's_a2', position: 'inside' },
    });
    expect(fieldDropTarget(A, 'Lead', { refId: 's_a3', position: 'after' })).toEqual({
      to: { refId: 's_a3', position: 'after' },
    });
    expect(fieldDropTarget(A, 'lead', { refId: 's_a6', position: 'before' })).toEqual({
      to: { refId: 's_a6', position: 'before' },
    });
    expect(fieldDropTarget(A, 'Lead', { refId: 's_a1', position: 'after' })).toEqual({
      problem: 'Drop Lead fields into a Lead UI Page Context',
    });
    expect(fieldDropTarget(B, 'Lead', { refId: 's_b2', position: 'after' })).toEqual({
      problem: 'Drop Lead fields into a Lead UI Page Context (this one is for Account)',
    });
    expect(fieldDropTarget(A, 'Lead', { refId: null, position: 'after' })).toHaveProperty(
      'problem',
    );
  });
});
