import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('Else', () => {
  it('runs only when the If did not', async () => {
    const r = await runSteps(
      [
        { id: 's_if', type: 'if', condition: '{flag}', steps: [] },
        {
          id: 's_el',
          type: 'else',
          steps: [{ id: 's_v', type: 'setValues', values: [{ name: 'ran', expr: 'else' }] }],
        },
      ],
      { flag: false },
    );
    expect(r.variables['ran']).toBe('else');
  });
  it('a new If starts a new chain', async () => {
    const r = await runSteps([
      { id: 's_if', type: 'if', condition: 'true', steps: [] },
      { id: 's_i2', type: 'if', condition: 'false', steps: [] },
      { id: 's_el', type: 'else', steps: [] },
    ]);
    expect(r.steps.map((s) => s.status)).toEqual(['passed', 'skipped', 'passed']);
  });
});
