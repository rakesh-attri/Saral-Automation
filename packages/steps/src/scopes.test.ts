import { describe, expect, it } from 'vitest';
import { VariableStore, flattenResults } from '@saral/engine';
import { runSteps } from './test-util';

/** Result scopes (F110): `group` lives while its group runs, `step` while its step runs. */
describe('result scopes', () => {
  it('a value stored at group scope is gone after the group ends; the test scope keeps it', async () => {
    const r = await runSteps([
      {
        id: 's_g1',
        type: 'group',
        name: 'Inner',
        steps: [
          {
            id: 's_1',
            type: 'setValues',
            values: [
              { name: 'inGroup', expr: 'G', scope: 'group' },
              { name: 'inTest', expr: 'T', scope: 'test' },
            ],
          },
          { id: 's_2', type: 'assert', actual: '{inGroup}', op: 'equals', expected: 'G' },
          // saveTo with a scope: the step's output in the group scope.
          {
            id: 's_3',
            type: 'setValues',
            values: [{ name: 'x', expr: '1' }],
            options: { saveTo: 'saved', saveScope: 'group' },
          },
          { id: 's_4', type: 'assert', actual: '{saved}', op: 'notEmpty' },
        ],
      },
      { id: 's_5', type: 'assert', actual: '{inTest}', op: 'equals', expected: 'T' },
      { id: 's_6', type: 'assert', actual: '{inGroup}', op: 'equals', expected: 'G' },
    ]);
    const all = flattenResults(r.steps);
    const status = (id: string) => all.find((s) => s.id === id)?.status;
    expect(status('s_2')).toBe('passed');
    expect(status('s_5')).toBe('passed');
    expect(status('s_6')).toBe('failed');
    expect(all.find((s) => s.id === 's_6')?.error?.message).toMatch(/inGroup/);
    expect(r.variables['inTest']).toBe('T');
    expect(r.variables).not.toHaveProperty('inGroup');
    expect(r.variables).not.toHaveProperty('saved');
  });

  it('frames: inner wins, step frames end with their step, outside a group = test', () => {
    const v = new VariableStore({ env: { a: 'env' } });
    v.set('a', 'test');
    v.pushFrame('group');
    v.set('a', 'group', 'group');
    v.pushFrame('step');
    v.set('a', 'step', 'step');
    expect([v.get('a'), v.scopeOf('a')]).toEqual(['step', 'step']);
    expect(v.entries()).toEqual([{ name: 'a', scope: 'step', value: 'step' }]);
    v.popFrame('step');
    expect([v.get('a'), v.scopeOf('a')]).toEqual(['group', 'group']);
    expect(() => v.popFrame('step')).toThrow(/out of order/);
    v.popFrame('group');
    expect(v.get('a')).toBe('test');
    v.set('b', 1, 'group'); // no group running: test scope
    expect(v.scopeOf('b')).toBe('test');
  });
});
