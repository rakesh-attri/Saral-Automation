import type { StepExecutor } from '@saral/engine';
import type { FailStep } from '@saral/model';
import { describe, schema } from './schema';

export class TestFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TestFailedError';
  }
}

/** Fails with the evaluated message (a Finally still runs). */
export const failStep: StepExecutor<FailStep> = {
  type: 'fail',
  schema,
  describe,
  execute(step, ctx) {
    return Promise.reject(new TestFailedError(ctx.text(step.message)));
  },
};
