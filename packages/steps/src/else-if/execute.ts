import { truthy, type StepExecutor } from '@saral/engine';
import type { ElseIfStep } from '@saral/model';
import { runBlock } from '../control/block';
import { describe, schema } from './schema';

/** Runs when no earlier branch of its chain ran (the runner decides) and the condition is true. */
export const elseIfStep: StepExecutor<ElseIfStep> = {
  type: 'elseIf',
  schema,
  describe,
  async execute(step, ctx) {
    const v = ctx.value(step.condition);
    if (!truthy(v)) return { skipped: `Condition is false (${JSON.stringify(v ?? null)})` };
    return runBlock(ctx, step.steps);
  },
};
