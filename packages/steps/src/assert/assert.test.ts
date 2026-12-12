import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('assert', () => {
  it('passes and fails with a readable message', async () => {
    const ok = await runSteps(
      [{ id: 's_1', type: 'assert', actual: '{Count(rows)}', op: 'equals', expected: '2' }],
      {
        rows: 'a;b',
      },
    );
    expect(ok.status).toBe('passed');
    const bad = await runSteps(
      [
        {
          id: 's_1',
          type: 'assert',
          actual: '{status}',
          op: 'equals',
          expected: 'New',
          message: 'Lead status',
        },
        { id: 's_2', type: 'assert', actual: 'x', op: 'notEmpty' },
      ],
      { status: 'Open' },
    );
    expect(bad.steps.map((s) => s.status)).toEqual(['failed', 'skipped']);
    expect(bad.steps[0]?.error).toMatchObject({
      name: 'AssertionFailedError',
      message: 'Lead status: expected "Open" to equal "New"',
    });
  });
  it('supports regex and empty checks', async () => {
    const r = await runSteps(
      [
        { id: 's_1', type: 'assert', actual: '00Q123', op: 'matches', expected: '^00Q' },
        { id: 's_2', type: 'assert', actual: '{blank}', op: 'empty' },
      ],
      { blank: '' },
    );
    expect(r.status).toBe('passed');
  });
});
