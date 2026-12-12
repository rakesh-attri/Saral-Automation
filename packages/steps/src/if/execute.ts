import { truthy, type StepExecutor } from '@saral/engine';
import type { IfStep } from '@saral/model';
import { runBlock } from '../control/block';
import { describe, schema } from './schema';

/** Runs its steps when the condition is true; otherwise it is skipped (and an Else may run). */
export const ifStep: StepExecutor<IfStep> = {
  type: 'if',
  schema,
  describe,
  async execute(step, ctx) {
    const v = ctx.value(step.condition);
    if (!truthy(v)) return { skipped: `Condition is false (${JSON.stringify(v ?? null)})` };
    return runBlock(ctx, step.steps);
  },
};
