import { GroupStepSchema, type GroupStep } from '@saral/model';
import type { StepExecutor } from '@saral/engine';
import { runBlock } from './control/block';

/** Runs its children in a group frame; a Break inside passes up to the enclosing loop. */
export const group: StepExecutor<GroupStep> = {
  type: 'group',
  schema: GroupStepSchema,
  describe: (s) => `Group ${s.name}`,
  execute: (step, ctx) => runBlock(ctx, step.steps),
};
