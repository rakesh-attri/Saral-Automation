import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('Fail', () => {
  it('fails with the evaluated message', async () => {
    const r = await runSteps([{ id: 's_f', type: 'fail', message: 'Status was {s}' }], {
      s: 'Closed',
    });
    expect(r.status).toBe('failed');
    expect(r.steps[0]?.error).toMatchObject({
      name: 'TestFailedError',
      message: 'Status was Closed',
    });
  });
});
