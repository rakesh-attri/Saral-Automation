import type { StepExecutor } from '@saral/engine';
import type { FinallyStep } from '@saral/model';
import { runBlock } from '../control/block';
import { describe, schema } from './schema';

/** Always runs at the end of its list, also after a failure or Break (the runner makes sure). */
export const finallyStep: StepExecutor<FinallyStep> = {
  type: 'finally',
  schema,
  describe,
  async execute(step, ctx) {
    const out = await runBlock(ctx, step.steps);
    // A Break inside Finally (outside a loop of its own) does not end the enclosing loop.
    delete out.control;
    return out;
  },
};
