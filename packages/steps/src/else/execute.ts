import type { StepExecutor } from '@saral/engine';
import type { ElseStep } from '@saral/model';
import { runBlock } from '../control/block';
import { describe, schema } from './schema';

/** Runs when no earlier branch of its chain ran (the runner decides). */
export const elseStep: StepExecutor<ElseStep> = {
  type: 'else',
  schema,
  describe,
  execute: (step, ctx) => runBlock(ctx, step.steps),
};
