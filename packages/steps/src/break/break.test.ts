import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('Break', () => {
  it('ends only the innermost loop', async () => {
    const r = await runSteps(
      [
        { id: 's_v', type: 'setValues', values: [{ name: 'seen', expr: '' }] },
        {
          id: 's_o',
          type: 'forEach',
          over: { kind: 'list', expr: 'a;b' },
          as: 'O',
          steps: [
            {
              id: 's_i',
              type: 'forEach',
              over: { kind: 'list', expr: '1;2;3' },
              as: 'I',
              steps: [
                {
                  id: 's_if',
                  type: 'if',
                  condition: '{I = "2"}',
                  steps: [{ id: 's_b', type: 'break' }],
                },
                { id: 's_a', type: 'setValues', values: [{ name: 'seen', expr: '{seen}{O}{I}' }] },
              ],
            },
          ],
        },
      ],
      {},
    );
    expect(r.variables['seen']).toBe('a1b1');
  });
});
