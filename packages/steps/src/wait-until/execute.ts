import { truthy, type StepExecutor } from '@saral/engine';
import type { WaitUntilStep } from '@saral/model';
import { describe, schema } from './schema';

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Wait until: evaluates `condition` up to `attempts` times, `intervalMs` apart, and passes on the
 * first true value (output: the attempt number). Never true → fails naming the condition.
 */
export const waitUntil: StepExecutor<WaitUntilStep> = {
  type: 'waitUntil',
  schema,
  describe,
  async execute(step, ctx) {
    let last: unknown;
    for (let attempt = 1; attempt <= step.attempts; attempt++) {
      last = ctx.value(step.condition);
      if (truthy(last)) {
        ctx.log(`condition true on attempt ${attempt}`);
        return { output: attempt };
      }
      if (attempt < step.attempts) await pause(step.intervalMs);
    }
    throw new Error(
      `Wait until: ${step.condition} was not true after ${step.attempts} attempt` +
        `${step.attempts === 1 ? '' : 's'} ${step.intervalMs} ms apart (last value: ${JSON.stringify(last ?? null)})`,
    );
  },
};
