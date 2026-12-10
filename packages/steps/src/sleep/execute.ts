import type { StepExecutor } from '@saral/engine';
import type { SleepStep } from '@saral/model';
import { describe, schema } from './schema';

/** Pauses for `ms` (the same pause as the `sleep` custom wait, as its own step). */
export const sleep: StepExecutor<SleepStep> = {
  type: 'sleep',
  schema,
  describe,
  async execute(step) {
    await new Promise<void>((r) => setTimeout(r, step.ms));
    return { output: step.ms };
  },
};
