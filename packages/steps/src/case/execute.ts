import type { StepExecutor } from '@saral/engine';
import type { CaseStep } from '@saral/model';
import { runBlock } from '../control/block';
import { describe, schema } from './schema';

/** Runs its steps; the enclosing Switch decides whether it runs. */
export const caseStep: StepExecutor<CaseStep> = {
  type: 'case',
  schema,
  describe,
  execute: (step, ctx) => runBlock(ctx, step.steps),
};
