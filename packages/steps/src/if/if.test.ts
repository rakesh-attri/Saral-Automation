import { describe, expect, it } from 'vitest';
import { flattenResults } from '@saral/engine';
import { runSteps } from '../test-util';
import { stepUis } from '../ui';

const set = (id: string, name: string, expr: string) => ({
  id,
  type: 'setValues',
  values: [{ name, expr }],
});

const chain = (x: number) =>
  runSteps(
    [
      { id: 's_if', type: 'if', condition: `{x > 10}`, steps: [set('s_a', 'r', 'big')] },
      { id: 's_ei', type: 'elseIf', condition: `{x > 5}`, steps: [set('s_b', 'r', 'mid')] },
      { id: 's_el', type: 'else', steps: [set('s_c', 'r', 'small')] },
    ],
    { x },
  );

describe('If / Else if / Else', () => {
  it('runs exactly one branch of the chain', async () => {
    for (const [x, want, statuses] of [
      [20, 'big', ['passed', 'skipped', 'skipped']],
      [7, 'mid', ['skipped', 'passed', 'skipped']],
      [1, 'small', ['skipped', 'skipped', 'passed']],
    ] as const) {
      const r = await chain(x);
      expect(r.status).toBe('passed');
      expect(r.variables['r']).toBe(want);
      expect(r.steps.map((s) => s.status)).toEqual(statuses);
    }
  });
  it('explains why a branch was skipped', async () => {
    const r = await chain(20);
    expect(r.steps[1]?.note).toBe('An earlier branch ran');
    const r2 = await chain(1);
    expect(r2.steps[0]?.note).toBe('Condition is false (false)');
  });
  it('a failing branch fails the test; the rest of the chain is skipped', async () => {
    const r = await runSteps([
      {
        id: 's_if',
        type: 'if',
        condition: '{1 = 1}',
        steps: [{ id: 's_f', type: 'fail', message: 'inside' }],
      },
      { id: 's_el', type: 'else', steps: [] },
      set('s_after', 'z', '1'),
    ]);
    expect(r.status).toBe('failed');
    expect(r.steps.map((s) => s.status)).toEqual(['failed', 'skipped', 'skipped']);
    expect(flattenResults(r.steps).find((s) => s.id === 's_f')?.error?.message).toBe('inside');
  });
  it('values stored at group scope end with the branch', async () => {
    const r = await runSteps([
      {
        id: 's_if',
        type: 'if',
        condition: 'yes',
        steps: [
          { id: 's_v', type: 'setValues', values: [{ name: 'g', expr: '1', scope: 'group' }] },
        ],
      },
    ]);
    expect(r.variables).not.toHaveProperty('g');
  });
  it('is in the Step Library under Control flow', () => {
    expect(stepUis.find((u) => u.type === 'if')).toMatchObject({
      title: 'If',
      category: 'Control flow',
    });
  });
});
