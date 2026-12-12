import { describe, expect, it } from 'vitest';
import { StepSchema, type Step } from './schemas/step';
import { TestCaseSchema, type TestCase } from './schemas/testCase';
import {
  applyOp,
  callDropStep,
  canMove,
  controlFlowProblem,
  defaultStep,
  fieldDropAction,
  objectDropStep,
  placementProblem,
  withDroppedField,
} from './tree';
import { STEP_TYPES } from './schemas/step';
import { findUsages, readsVariable } from './usages';
import { validateProject } from './validate';
import { variablesInScope } from './scope';

const s = (x: object): Step => StepSchema.parse(x);
const test = (steps: object[], extra: object = {}): TestCase =>
  TestCaseSchema.parse({ id: 't_1', name: 'T', steps, ...extra });

const ifStep = s({ id: 's_if', type: 'if', condition: '{a}', steps: [] });
const elseStep = s({ id: 's_el', type: 'else', steps: [] });
const sleep = (id: string) => s({ id, type: 'sleep', ms: 1 });

describe('M8 step schemas', () => {
  it('every step type has a valid default step', () => {
    for (const type of STEP_TYPES) {
      const step = defaultStep(type, { id: 's_1', connection: 'C' });
      expect(step.type).toBe(type);
    }
  });
  it('parses For Each sources', () => {
    const f = s({
      id: 's_f',
      type: 'forEach',
      over: { kind: 'data', file: 'data/leads.xlsx', sheet: 'Leads', range: 'A1:C6' },
      steps: [],
    });
    expect(f.type === 'forEach' && f.as).toBe('Item');
    expect(() => s({ id: 's_f', type: 'forEach', over: { kind: 'data', file: 'x.xlsx' } })).toThrow(
      /data\//,
    );
  });
  it('parses test-level M8 fields', () => {
    const t = test([], {
      reusable: true,
      inputs: { LastName: { required: true }, Status: { default: 'Open' } },
      outputs: ['LeadId'],
      data: { file: 'data/leads.csv', filter: '{Status = "Open"}' },
      setup: ['tests/setup/A.test.yaml'],
      cleanup: 'off',
    });
    expect(t.data?.session).toBe('shared');
    expect(t.inputs?.['LastName']?.required).toBe(true);
  });
});

describe('control-flow placement', () => {
  it('Else must follow If', () => {
    const t = test([sleep('s_a')]);
    expect(placementProblem(t, [elseStep], { refId: 's_a', position: 'after' })).toMatch(
      /must directly follow an If/,
    );
    const t2 = test([ifStep, sleep('s_a')]);
    expect(placementProblem(t2, [elseStep], { refId: 's_if', position: 'after' })).toBeNull();
  });
  it('Case only inside Switch; Switch holds only cases', () => {
    const sw = s({ id: 's_sw', type: 'switch', value: '{x}', steps: [] });
    const c = s({ id: 's_c', type: 'case', values: ['1'], steps: [] });
    const t = test([sw]);
    expect(placementProblem(t, [c], { refId: 's_sw', position: 'inside' })).toBeNull();
    expect(placementProblem(t, [c], { refId: 's_sw', position: 'after' })).toMatch(/Switch/);
    expect(placementProblem(t, [sleep('s_z')], { refId: 's_sw', position: 'inside' })).toMatch(
      /only Case/,
    );
  });
  it('Break only inside a loop', () => {
    const loop = s({ id: 's_l', type: 'while', condition: '{x}', steps: [] });
    const brk = s({ id: 's_b', type: 'break' });
    const t = test([loop, sleep('s_a')]);
    expect(placementProblem(t, [brk], { refId: 's_a', position: 'after' })).toMatch(/Break/);
    expect(placementProblem(t, [brk], { refId: 's_l', position: 'inside' })).toBeNull();
  });
  it('Finally must stay last', () => {
    const fin = s({ id: 's_fi', type: 'finally', steps: [] });
    const t = test([sleep('s_a'), fin]);
    expect(canMove(t, ['s_a'], { refId: 's_fi', position: 'after' })).toMatch(/Finally/);
    expect(() =>
      applyOp(t, { kind: 'insert', step: sleep('s_b'), to: { refId: null, position: 'after' } }),
    ).toThrow(/Finally/);
  });
  it('UI actions inside If still need a Page Context', () => {
    const t = test([ifStep]);
    const ui = defaultStep('ui.action', { id: 's_u', connection: 'C' });
    expect(placementProblem(t, [ui], { refId: 's_if', position: 'inside' })).toMatch(
      /Page Context/,
    );
  });
  it('controlFlowProblem points at the bad step', () => {
    expect(controlFlowProblem([sleep('s_a'), elseStep])).toEqual({
      stepId: 's_el',
      message: 'Else must directly follow an If or Else if step',
    });
    expect(controlFlowProblem([ifStep, elseStep])).toBeNull();
  });
});

describe('Find Usages (M8 kinds)', () => {
  const caller = test(
    [
      s({ id: 's_v', type: 'setValues', values: [{ name: 'Total', expr: '1' }] }),
      s({ id: 's_r', type: 'assert', actual: '{Total + 1}', op: 'equals', expected: '"Total"' }),
      s({
        id: 's_c',
        type: 'callTest',
        test: 'tests/reusable/CreateLead.test.yaml',
        inputs: {},
      }),
      s({
        id: 's_f',
        type: 'forEach',
        over: { kind: 'data', file: 'data/leads.xlsx' },
        steps: [s({ id: 's_w', type: 'writeExcel', file: 'data/out.xlsx', rows: '{Item}' })],
      }),
    ],
    { data: { file: 'data/leads.xlsx' }, setup: ['tests/reusable/CreateLead.test.yaml'] },
  );
  const src = { tests: { 'tests/Caller.test.yaml': caller } };
  it('variables: stores and reads, ignoring string literals', () => {
    expect(findUsages(src, { kind: 'variable', name: 'Total' }).map((u) => u.what)).toEqual([
      'stores Total',
      'reads Total',
    ]);
    expect(readsVariable('{"Total"}', 'Total')).toBe(false);
    expect(readsVariable('{Count(Total)}', 'Total')).toBe(true);
    expect(readsVariable('{Total.Name}', 'Total')).toBe(true);
    expect(readsVariable('{x.Total}', 'Total')).toBe(false);
  });
  it('Reusable tests: Call Test and setup', () => {
    const u = findUsages(src, {
      kind: 'reusableTest',
      path: 'tests/reusable/CreateLead.test.yaml',
    });
    expect(u.map((x) => [x.stepId, x.what])).toEqual([
      [null, 'Setup test'],
      ['s_c', 'Call Test tests/reusable/CreateLead.test.yaml'],
    ]);
  });
  it('data files and step types', () => {
    const u = findUsages(src, { kind: 'dataFile', path: 'data/leads.xlsx' });
    expect(u.map((x) => x.what)).toEqual(['Data source', 'For Each data rows']);
    const w = findUsages(src, { kind: 'stepType', type: 'writeExcel' });
    expect(w).toEqual([
      {
        path: 'tests/Caller.test.yaml',
        stepId: 's_w',
        trail: ['For Each · Item'],
        what: 'Write Excel',
      },
    ]);
  });
});

describe('Validate Project (M8 checks)', () => {
  const reusable = test([], {
    reusable: true,
    inputs: { LastName: { required: true } },
    outputs: ['LeadId'],
  });
  it('reports missing tests, inputs, outputs, data files and control flow', () => {
    const caller = test(
      [
        s({
          id: 's_c',
          type: 'callTest',
          test: 'tests/R.test.yaml',
          inputs: { Nope: '1' },
          outputs: { Other: 'x' },
        }),
        s({ id: 's_d', type: 'callTest', test: 'tests/Missing.test.yaml' }),
        s({ id: 's_e', type: 'else', steps: [] }),
      ],
      { data: { file: 'data/none.csv' } },
    );
    const problems = validateProject({
      tests: { 'tests/R.test.yaml': reusable, 'tests/C.test.yaml': caller },
      connections: {},
      environments: {},
      dataFiles: ['data/leads.xlsx'],
    }).map((p) => `${p.kind} ${p.stepId ?? '-'} ${p.message}`);
    expect(problems).toEqual([
      'reference - Data source: no file data/none.csv',
      'controlFlow s_e Else must directly follow an If or Else if step',
      'reference s_c Call Test: tests/R.test.yaml has no input "Nope"',
      'reference s_c Call Test: required input "LastName" of tests/R.test.yaml is not given',
      'reference s_c Call Test: tests/R.test.yaml has no output "Other"',
      'reference s_d Call Test: no test tests/Missing.test.yaml',
    ]);
  });
});

describe('variablesInScope (M8)', () => {
  it('adds inputs, loop items, call outputs and data variables', () => {
    const t = test(
      [
        s({
          id: 's_f',
          type: 'forEach',
          over: { kind: 'list', expr: '{rows}' },
          as: 'Lead',
          indexAs: 'i',
          steps: [],
        }),
        s({
          id: 's_c',
          type: 'callTest',
          test: 'tests/R.test.yaml',
          outputs: { LeadId: 'NewId' },
        }),
        sleep('s_end'),
      ],
      { inputs: { In1: {} }, data: { file: 'data/a.csv' } },
    );
    expect(variablesInScope(t, 's_end', ['Company'])).toEqual([
      'Company',
      'DataRow',
      'DataRowNumber',
      'i',
      'In1',
      'LastRecordId',
      'Lead',
      'NewId',
      'RecordId',
    ]);
  });
});

describe('drops (M8)', () => {
  const create = s({
    id: 's_c',
    type: 'sf.create',
    connection: 'C',
    object: 'Lead',
    fields: { LastName: 'x' },
  });
  const read = s({ id: 's_r', type: 'sf.read', connection: 'C', object: 'Lead', recordId: '{id}' });
  const t = test([create, read]);
  it('a field dropped on an API step joins its fields', () => {
    expect(fieldDropAction(t, 'Lead', 'Company', { refId: 's_c', position: 'after' })).toEqual({
      addField: 's_c',
    });
    expect(fieldDropAction(t, 'Lead', 'lastname', { refId: 's_c', position: 'inside' })).toEqual({
      problem: 'Salesforce Create already has lastname',
    });
    expect(fieldDropAction(t, 'Account', 'Name', { refId: 's_r', position: 'after' })).toEqual({
      problem: 'This Salesforce Read is for Lead, not Account',
    });
    expect(withDroppedField(read, 'Status')).toMatchObject({ fields: ['Status'] });
    expect(withDroppedField(create, 'Company')).toMatchObject({
      fields: { LastName: 'x', Company: '' },
    });
  });
  it('an object drop adds a Salesforce Create; a test drop a Call Test with its inputs', () => {
    const r = objectDropStep(t, 'Account', { refId: 's_r', position: 'after' }, 's_n');
    expect(r).toMatchObject({ step: { type: 'sf.create', object: 'Account', connection: 'C' } });
    const called = test([], { inputs: { A: {}, B: { required: true } }, outputs: ['Out'] });
    expect(callDropStep('tests/R.test.yaml', called, 's_k')).toMatchObject({
      type: 'callTest',
      test: 'tests/R.test.yaml',
      inputs: { A: '', B: '' },
      outputs: { Out: 'Out' },
    });
  });
  it('Test settings: one undo entry per field, id and steps kept', () => {
    const base = test([sleep('s_a')], { tags: ['x'] });
    const r = applyOp(base, {
      kind: 'settings',
      settings: { tags: [], data: { file: 'data/a.csv', session: 'shared' }, cleanup: 'off' },
    });
    expect(r.test).toMatchObject({ id: 't_1', name: 'T', cleanup: 'off', tags: [] });
    expect(r.test.steps).toHaveLength(1);
    expect(r.label).toBe('Edit test settings');
  });
});
