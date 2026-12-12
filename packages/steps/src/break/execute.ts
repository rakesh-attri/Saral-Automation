import type { StepExecutor } from '@saral/engine';
import type { BreakStep } from '@saral/model';
import { describe, schema } from './schema';

/** Ends the innermost For Each or While. */
export const breakStep: StepExecutor<BreakStep> = {
  type: 'break',
  schema,
  describe,
  execute: () => Promise.resolve({ control: 'break' }),
};
