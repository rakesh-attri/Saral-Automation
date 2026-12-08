import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('setValues', () => {
  it('evaluates in order into the requested scopes', async () => {
    const r = await runSteps(
      [
        {
          id: 's_1',
          type: 'setValues',
          values: [
            { name: 'first', expr: '{Upper(who)}' },
            { name: 'both', expr: '{first}-{DateAdd("2026-01-01", 1)}' },
            { name: 'planWide', expr: '7', scope: 'plan' },
          ],
        },
      ],
      { who: 'ada' },
    );
    expect(r.status).toBe('passed');
    expect(r.variables).toEqual({ first: 'ADA', both: 'ADA-2026-01-02' });
    expect(r.steps[0]?.output).toEqual({ first: 'ADA', both: 'ADA-2026-01-02', planWide: '7' });
  });
  it('fails on a bad expression', async () => {
    const r = await runSteps([
      { id: 's_1', type: 'setValues', values: [{ name: 'x', expr: '{nope}' }] },
    ]);
    expect(r.steps[0]?.error?.message).toMatch(/Unknown variable "nope"/);
  });
});
