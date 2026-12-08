import type { StepExecutor } from '@saral/engine';
import type { SetValuesStep } from '@saral/model';
import { describe, schema } from './schema';

/** Evaluates each expression in order (later values may use earlier ones) and stores it. */
export const setValues: StepExecutor<SetValuesStep> = {
  type: 'setValues',
  schema,
  describe,
  async execute(step, ctx) {
    const out: Record<string, unknown> = {};
    for (const v of step.values) {
      out[v.name] = ctx.value(v.expr);
      ctx.setVar(v.name, out[v.name], v.scope);
    }
    return Promise.resolve({ output: out });
  },
};
