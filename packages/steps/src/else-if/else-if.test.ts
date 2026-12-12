import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('Else if', () => {
  it('several Else ifs: the first true one runs', async () => {
    const r = await runSteps(
      [
        { id: 's_if', type: 'if', condition: '{n = 1}', steps: [] },
        { id: 's_e2', type: 'elseIf', condition: '{n = 2}', steps: [] },
        { id: 's_e3', type: 'elseIf', condition: '{n > 1}', steps: [] },
      ],
      { n: 2 },
    );
    expect(r.steps.map((s) => s.status)).toEqual(['skipped', 'passed', 'skipped']);
  });
  it('without an If before it, it fails at run time', async () => {
    const r = await runSteps([
      { id: 's_s', type: 'sleep', ms: 1 },
      { id: 's_e', type: 'elseIf', condition: 'x', steps: [] },
    ]);
    expect(r.status).toBe('failed');
    expect(r.steps[1]?.error?.message).toMatch(/must follow an If/);
  });
});
