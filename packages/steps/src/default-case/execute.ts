import type { StepExecutor } from '@saral/engine';
import type { DefaultCaseStep } from '@saral/model';
import { runBlock } from '../control/block';
import { describe, schema } from './schema';

/** Runs its steps when no Case of the Switch matched (the Switch decides). */
export const defaultCaseStep: StepExecutor<DefaultCaseStep> = {
  type: 'defaultCase',
  schema,
  describe,
  execute: (step, ctx) => runBlock(ctx, step.steps),
};
