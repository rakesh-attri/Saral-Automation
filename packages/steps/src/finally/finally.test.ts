import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

const mark = { id: 's_m', type: 'setValues', values: [{ name: 'cleaned', expr: 'yes' }] };

describe('Finally', () => {
  it('runs after a failed step; steps between are skipped', async () => {
    const r = await runSteps([
      { id: 's_f', type: 'fail', message: 'boom {1 + 1}' },
      { id: 's_x', type: 'sleep', ms: 1 },
      { id: 's_fi', type: 'finally', steps: [mark] },
    ]);
    expect(r.status).toBe('failed');
    expect(r.steps.map((s) => s.status)).toEqual(['failed', 'skipped', 'passed']);
    expect(r.steps[0]?.error).toMatchObject({ name: 'TestFailedError', message: 'boom 2' });
    expect(r.variables['cleaned']).toBe('yes');
  });
  it('runs inside a loop iteration after Break', async () => {
    const r = await runSteps(
      [
        {
          id: 's_l',
          type: 'forEach',
          over: { kind: 'list', expr: '{list}' },
          steps: [
            { id: 's_b', type: 'break' },
            { id: 's_fi', type: 'finally', steps: [mark] },
          ],
        },
      ],
      { list: [1, 2] },
    );
    expect(r.status).toBe('passed');
    expect(r.steps[0]?.output).toBe(1);
    expect(r.variables['cleaned']).toBe('yes');
  });
  it('a failing Finally fails the test', async () => {
    const r = await runSteps([
      { id: 's_fi', type: 'finally', steps: [{ id: 's_f', type: 'fail', message: 'x' }] },
    ]);
    expect(r.status).toBe('failed');
  });
});
