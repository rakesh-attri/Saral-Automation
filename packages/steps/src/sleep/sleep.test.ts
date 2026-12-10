import { describe, expect, it } from 'vitest';
import { SleepStepSchema, TestCaseSchema } from '@saral/model';
import { runSteps } from '../test-util';
import { describe as describeStep } from './schema';
import { stepUis } from '../ui';

describe('sleep', () => {
  it('a 500 ms sleep takes at least 500 ms', async () => {
    const started = Date.now();
    const r = await runSteps([{ id: 's_1', type: 'sleep', ms: 500 }]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(500);
    expect(r.status).toBe('passed');
    expect(r.steps[0]?.durationMs).toBeGreaterThanOrEqual(495);
  });

  it('validates the pause and keeps a step timeout above the longest one', () => {
    const s = SleepStepSchema.parse({ id: 's_1', type: 'sleep', ms: 1000 });
    expect(describeStep(s)).toBe('Sleep 1000 ms');
    expect(s.waits.timeoutMs).toBeGreaterThan(3_600_000);
    expect(() => SleepStepSchema.parse({ id: 's_1', type: 'sleep', ms: -1 })).toThrow();
    expect(() => SleepStepSchema.parse({ id: 's_1', type: 'sleep', ms: 3_600_001 })).toThrow();
    expect(
      TestCaseSchema.parse({ id: 't_1', name: 'x', steps: [{ id: 's_1', type: 'sleep', ms: 5 }] })
        .steps[0]?.type,
    ).toBe('sleep');
  });

  it('is in the Step Library', () => {
    expect(stepUis.find((u) => u.type === 'sleep')).toMatchObject({
      title: 'Sleep',
      category: 'Control flow',
    });
  });
});
