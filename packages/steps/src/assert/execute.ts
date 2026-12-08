import { assertValue, type StepExecutor } from '@saral/engine';
import type { AssertStep } from '@saral/model';
import { describe, schema } from './schema';

export const assert: StepExecutor<AssertStep> = {
  type: 'assert',
  schema,
  describe,
  async execute(step, ctx) {
    const actual = ctx.value(step.actual);
    const expected = step.expected === undefined ? undefined : ctx.value(step.expected);
    assertValue(actual, step.op, expected, step.message);
    return Promise.resolve({ output: actual });
  },
};
