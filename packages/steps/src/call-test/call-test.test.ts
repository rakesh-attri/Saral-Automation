import { describe, expect, it } from 'vitest';
import { flattenResults, VariableStore } from '@saral/engine';
import { runSteps } from '../test-util';

const reusable = {
  id: 't_r',
  name: 'Make name',
  reusable: true,
  inputs: { First: { required: true }, Last: { default: 'Doe' } },
  outputs: ['Full'],
  steps: [
    {
      id: 's_r1',
      type: 'setValues',
      values: [{ name: 'Full', expr: '{First} {Last}', scope: 'reusable' }],
    },
    // Test scope reaches the caller's test.
    { id: 's_r3', type: 'setValues', values: [{ name: 'Shared', expr: 'from call' }] },
  ],
};
const files = { 'tests/reusable/MakeName.test.yaml': reusable };
const call = (inputs: Record<string, string>, extra: object = {}) => ({
  id: 's_c',
  type: 'callTest',
  test: 'tests/reusable/MakeName.test.yaml',
  inputs,
  outputs: { Full: 'Name' },
  ...extra,
});

describe('Call Test', () => {
  it('passes inputs (and defaults), returns outputs, shows the called steps', async () => {
    const r = await runSteps(
      [
        {
          id: 's_g',
          type: 'group',
          name: 'G',
          steps: [
            {
              id: 's_s',
              type: 'setValues',
              values: [{ name: 'Secret', expr: 'x', scope: 'group' }],
            },
            call({ First: '{who}' }),
          ],
        },
      ],
      { who: 'Ada' },
      { files },
    );
    expect(r.status).toBe('passed');
    expect(r.variables['Name']).toBe('Ada Doe');
    expect(r.variables['Shared']).toBe('from call');
    expect(r.variables).not.toHaveProperty('Full');
    const c = flattenResults(r.steps).find((s) => s.id === 's_c');
    expect(c?.children.map((x) => x.id)).toEqual(['s_r1', 's_r3']);
    expect(c?.output).toEqual({ Full: 'Ada Doe' });
    expect(c?.logs[0]).toBe('call tests/reusable/MakeName.test.yaml (shared session)');
  });
  it('the called test cannot read the caller group values', async () => {
    const r = await runSteps(
      [
        {
          id: 's_g',
          type: 'group',
          name: 'G',
          steps: [
            {
              id: 's_s',
              type: 'setValues',
              values: [{ name: 'Secret', expr: 'x', scope: 'group' }],
            },
            call({ First: 'a' }),
          ],
        },
      ],
      {},
      {
        files: {
          'tests/reusable/MakeName.test.yaml': {
            ...reusable,
            steps: [
              ...reusable.steps,
              { id: 's_r9', type: 'assert', actual: '{Secret}', op: 'notEmpty' },
            ],
          },
        },
      },
    );
    expect(JSON.stringify(r.steps)).toMatch(/Unknown variable \\"Secret\\"/);
  });
  it('fails on a missing required input or an unknown input', async () => {
    const r = await runSteps([call({})], {}, { files });
    expect(r.steps[0]?.error?.message).toMatch(/required input "First" is not given/);
    const u = await runSteps([call({ First: 'a', Nope: 'b' })], {}, { files });
    expect(u.steps[0]?.error?.message).toMatch(/no input "Nope"/);
  });
  it('fails when the called test does not set an output', async () => {
    const r = await runSteps(
      [call({ First: 'a' })],
      {},
      {
        files: {
          'tests/reusable/MakeName.test.yaml': { ...reusable, steps: [] },
        },
      },
    );
    expect(r.steps[0]?.error?.message).toMatch(/output "Full" was not set/);
  });
  it('stops a test that calls itself', async () => {
    const self = {
      id: 't_s',
      name: 'Self',
      reusable: true,
      steps: [{ id: 's_1', type: 'callTest', test: 'tests/Self.test.yaml' }],
    };
    const r = await runSteps(
      [{ id: 's_c', type: 'callTest', test: 'tests/Self.test.yaml' }],
      {},
      { files: { 'tests/Self.test.yaml': self } },
    );
    expect(r.status).toBe('failed');
    expect(JSON.stringify(r.steps)).toMatch(/nested deeper than 20/);
  });
  it('reusable scope: isolated from the caller frames, falls back to test outside a call', () => {
    const v = new VariableStore();
    v.pushFrame('group', { g: 1 });
    v.pushFrame('reusable', { In: 2 });
    expect(v.get('g')).toBeUndefined();
    expect(v.get('In')).toBe(2);
    v.set('x', 3, 'group'); // no group frame inside the call: the call's scope
    expect(v.popFrame('reusable')).toEqual({ In: 2, x: 3 });
    expect(v.get('g')).toBe(1);
    v.popFrame('group');
    v.set('y', 4, 'reusable');
    expect(v.scope('test')).toEqual({ y: 4 });
  });
  it('setup and teardown tests run around the steps; teardown runs after a failure', async () => {
    const mk = (id: string, name: string, v: string) => ({
      id,
      name,
      steps: [{ id: 's_x', type: 'setValues', values: [{ name: v, expr: 'done' }] }],
    });
    const r = await runSteps(
      [{ id: 's_f', type: 'fail', message: 'main failed' }],
      {},
      {
        test: { setup: ['tests/Setup.test.yaml'], teardown: ['tests/Teardown.test.yaml'] },
        files: {
          'tests/Setup.test.yaml': mk('t_a', 'Setup', 'setupRan'),
          'tests/Teardown.test.yaml': mk('t_b', 'Teardown', 'teardownRan'),
        },
      },
    );
    expect(r.steps.map((s) => [s.type, s.status])).toEqual([
      ['setup', 'passed'],
      ['fail', 'failed'],
      ['teardown', 'passed'],
    ]);
    expect(r.variables).toMatchObject({ setupRan: 'done', teardownRan: 'done' });
  });
  it('a failed setup skips the steps', async () => {
    const r = await runSteps(
      [{ id: 's_s', type: 'sleep', ms: 1 }],
      {},
      { test: { setup: ['tests/Missing.test.yaml'] } },
    );
    expect(r.status).toBe('failed');
    expect(r.steps.map((s) => s.status)).toEqual(['failed', 'skipped']);
  });
});
