import { GroupStepSchema, type GroupStep } from '@saral/model';
import type { StepExecutor } from '@saral/engine';

/** Runs its children (full control flow arrives in M8). */
export const group: StepExecutor<GroupStep> = {
  type: 'group',
  schema: GroupStepSchema,
  describe: (s) => `Group ${s.name}`,
  async execute(step, ctx) {
    const { results, failed } = await ctx.runSteps(step.steps);
    return { children: results, failed };
  },
};
