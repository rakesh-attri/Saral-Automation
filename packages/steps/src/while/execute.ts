import { StepFailure, groupResult, truthy, type StepExecutor } from '@saral/engine';
import type { StepResult } from '@saral/engine';
import type { WhileStep } from '@saral/model';
import { describe, schema } from './schema';

/**
 * Runs its steps while the condition is true, one result per iteration. Fails when the
 * condition is still true after `maxIterations` (a guard against endless loops), or when an
 * iteration fails (unless the test's error mode is `continue`). Output: the iteration count.
 */
export const whileStep: StepExecutor<WhileStep> = {
  type: 'while',
  schema,
  describe,
  async execute(step, ctx) {
    const children: StepResult[] = [];
    let failed = false;
    let n = 0;
    while (truthy(ctx.value(step.condition))) {
      if (n >= step.maxIterations)
        throw new StepFailure(
          `While: ${step.condition} is still true after ${step.maxIterations} iteration${step.maxIterations === 1 ? '' : 's'} (Max iterations)`,
          children,
          'MaxIterationsError',
        );
      n++;
      const started = new Date();
      ctx.vars.pushFrame('group');
      let out;
      try {
        out = await ctx.runSteps(step.steps);
      } finally {
        ctx.vars.popFrame('group');
      }
      children.push(groupResult(`${step.id}#${n}`, 'iteration', `Iteration ${n}`, started, out));
      if (out.failed) {
        failed = true;
        if (ctx.onError !== 'continue') break;
      }
      if (out.control === 'break') break;
    }
    return { children, failed, output: n };
  },
};
