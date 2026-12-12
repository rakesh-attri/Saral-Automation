import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

const inc = { id: 's_i', type: 'setValues', values: [{ name: 'n', expr: '{n + 1}' }] };

describe('While', () => {
  it('loops while the condition holds', async () => {
    const r = await runSteps([
      { id: 's_0', type: 'setValues', values: [{ name: 'n', expr: '{0}' }] },
      { id: 's_w', type: 'while', condition: '{n < 3}', steps: [inc] },
    ]);
    expect(r.status).toBe('passed');
    expect(r.variables['n']).toBe(3);
    expect(r.steps[1]?.output).toBe(3);
  });
  it('fails after Max iterations, keeping the iterations that ran', async () => {
    const r = await runSteps([
      { id: 's_0', type: 'setValues', values: [{ name: 'n', expr: '{0}' }] },
      { id: 's_w', type: 'while', condition: 'true', maxIterations: 4, steps: [inc] },
    ]);
    expect(r.status).toBe('failed');
    expect(r.steps[1]?.error?.message).toMatch(/still true after 4 iterations/);
    expect(r.steps[1]?.children).toHaveLength(4);
  });
  it('Break inside a Group inside the loop ends the loop', async () => {
    const r = await runSteps([
      { id: 's_0', type: 'setValues', values: [{ name: 'n', expr: '{0}' }] },
      {
        id: 's_w',
        type: 'while',
        condition: 'true',
        steps: [
          inc,
          {
            id: 's_g',
            type: 'group',
            name: 'G',
            steps: [
              {
                id: 's_if',
                type: 'if',
                condition: '{n = 2}',
                steps: [{ id: 's_b', type: 'break' }],
              },
            ],
          },
        ],
      },
    ]);
    expect(r.status).toBe('passed');
    expect(r.variables['n']).toBe(2);
  });
});
