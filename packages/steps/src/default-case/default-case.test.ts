import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('Default case', () => {
  it('a Switch with no match and no default runs nothing and passes', async () => {
    const r = await runSteps([
      {
        id: 's_sw',
        type: 'switch',
        value: 'x',
        steps: [{ id: 's_c', type: 'case', values: ['y'], steps: [] }],
      },
    ]);
    expect(r.status).toBe('passed');
    expect(r.steps[0]?.children[0]?.note).toBe('Value does not match');
  });
});
