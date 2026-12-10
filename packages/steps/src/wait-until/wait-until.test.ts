import { describe, expect, it, vi } from 'vitest';
import { WaitUntilStepSchema } from '@saral/model';
import { flattenResults, type RunContext } from '@saral/engine';
import { runSteps } from '../test-util';
import { stepUis } from '../ui';
import { waitUntil } from './execute';
import { describe as describeStep } from './schema';

const step = (attempts: number, intervalMs = 10) =>
  WaitUntilStepSchema.parse({
    id: 's_w',
    type: 'waitUntil',
    condition: "{status = 'Done'}",
    attempts,
    intervalMs,
  });

/** A run context whose condition values follow a script, one per poll. */
function polls(values: unknown[]) {
  const value = vi.fn(() => values.shift() ?? false);
  const log = vi.fn();
  return { ctx: { value, log } as unknown as RunContext, value, log };
}

describe('Wait until', () => {
  it('validates, describes and is in the Step Library', () => {
    const s = WaitUntilStepSchema.parse({ id: 's_1', type: 'waitUntil', condition: '{ok}' });
    expect(s).toMatchObject({ attempts: 10, intervalMs: 1000 });
    expect(describeStep(s)).toBe('Wait until {ok} (10 × 1000 ms)');
    expect(s.waits.timeoutMs).toBeGreaterThan(3_600_000);
    expect(() => WaitUntilStepSchema.parse({ ...s, attempts: 0 })).toThrow();
    expect(stepUis.find((u) => u.type === 'waitUntil')).toMatchObject({
      title: 'Wait until',
      category: 'Control flow',
    });
  });

  it('passes on the poll where the condition turns true (3rd)', async () => {
    const { ctx, value, log } = polls([false, '', true]);
    const started = Date.now();
    await expect(waitUntil.execute(step(5, 30), ctx)).resolves.toEqual({ output: 3 });
    expect(value).toHaveBeenCalledTimes(3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(55);
    expect(log).toHaveBeenCalledWith('condition true on attempt 3');
  });

  it('never true → fails after N attempts, naming the condition', async () => {
    const { ctx, value } = polls([]);
    await expect(waitUntil.execute(step(4), ctx)).rejects.toThrow(
      "Wait until: {status = 'Done'} was not true after 4 attempts 10 ms apart (last value: false)",
    );
    expect(value).toHaveBeenCalledTimes(4);
  });

  it('runs through the Engine with real expressions', async () => {
    const r = await runSteps([
      { id: 's_1', type: 'setValues', values: [{ name: 'status', expr: 'Done' }] },
      { ...step(3), id: 's_2' },
      { id: 's_3', type: 'waitUntil', condition: "{status = 'Open'}", attempts: 2, intervalMs: 0 },
    ]);
    const all = flattenResults(r.steps);
    expect(all.find((s) => s.id === 's_2')).toMatchObject({ status: 'passed', output: 1 });
    expect(all.find((s) => s.id === 's_3')?.error?.message).toMatch(/after 2 attempts/);
  });
});
