import { describe, expect, it } from 'vitest';
import { LEGACY_STEP_TYPES } from './legacy';
import { ConnectionSchema, EnvironmentSchema, TestCaseSchema } from './index';
import { validateProject } from './validate';

const conn = ConnectionSchema.parse({ name: 'AdminDev', auth: 'sfCli', alias: 'saral-dev' });
const env = EnvironmentSchema.parse({ name: 'dev', connections: { Main: 'AdminDev' } });
const test = (connection: string, field: string) =>
  TestCaseSchema.parse({
    id: 't_v',
    name: 'V',
    steps: [
      {
        id: 's_1',
        type: 'ui.pageContext',
        connection,
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
        steps: [
          {
            id: 's_2',
            type: 'ui.action',
            target: { kind: 'sfField', object: 'Lead', field },
            interaction: 'set',
            value: { type: 'text', expr: 'x' },
          },
        ],
      },
      {
        id: 's_3',
        type: 'sf.create',
        connection: 'Main',
        object: 'Lead',
        fields: { company: 'x' },
      },
    ],
  });
const leadFields = new Set(['Company', 'LastName']);
const base = {
  connections: { 'connections/AdminDev.yaml': conn },
  environments: { 'environments/dev.yaml': env },
  fieldsOf: (o: string) => (o === 'Lead' ? leadFields : null),
};

describe('Validate Project', () => {
  it('reports a bad connection name and an unknown field with file and step id', () => {
    const p = validateProject({
      ...base,
      tests: { 'tests/a.test.yaml': test('AdminDve', 'Compnay') },
    });
    expect(p.map((x) => [x.path, x.stepId, x.kind])).toEqual([
      ['tests/a.test.yaml', 's_1', 'connection'],
      ['tests/a.test.yaml', 's_2', 'field'],
    ]);
    expect(p[0]?.message).toContain('AdminDve');
    expect(p[1]?.message).toContain('Lead.Compnay');
  });

  it('a clean project has no problems (aliases count, field case ignored, uncached skipped)', () => {
    expect(
      validateProject({ ...base, tests: { 't.test.yaml': test('admindev', 'company') } }),
    ).toEqual([]);
    expect(
      validateProject({
        ...base,
        fieldsOf: () => null,
        tests: { 't.test.yaml': test('AdminDev', 'Nope') },
      }),
    ).toEqual([]);
  });

  it('reports schema errors, legacy ids in the file and Run as user via a missing connection', () => {
    const [old, now] = Object.entries(LEGACY_STEP_TYPES)[0] ?? ['', ''];
    const p = validateProject({
      ...base,
      connections: {
        ...base.connections,
        'connections/As.yaml': ConnectionSchema.parse({
          name: 'As',
          auth: 'runAs',
          runAs: { via: 'Gone', user: 'u@x.dev' },
        }),
      },
      tests: { 't.test.yaml': test('AdminDev', 'Company') },
      rawTests: { 't.test.yaml': `steps:\n  - id: s_1\n    type: ${old}\n` },
      schemaErrors: [
        {
          file: 'tests/bad.test.yaml',
          issues: [{ path: 'name', message: 'Required', line: 2, column: 1 }],
        },
      ],
    });
    expect(p.map((x) => [x.path, x.kind])).toEqual([
      ['tests/bad.test.yaml', 'schema'],
      ['connections/As.yaml', 'connection'],
      ['t.test.yaml', 'legacy'],
    ]);
    expect(p[0]).toMatchObject({ line: 2, message: 'name: Required' });
    expect(p[2]?.message).toContain(now);
  });
});
