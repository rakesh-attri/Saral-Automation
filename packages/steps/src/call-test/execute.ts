import { runCall, type StepExecutor } from '@saral/engine';
import type { CallTestStep } from '@saral/model';
import { describe, schema } from './schema';

/**
 * Call Test: runs a Reusable test with the evaluated inputs (sharing the caller's session unless
 * `session: new`) and stores each output in the mapped variable (at `options.saveScope`, default
 * test). The called test's step results are the children; output: every output value.
 */
export const callTest: StepExecutor<CallTestStep> = {
  type: 'callTest',
  schema,
  describe,
  async execute(step, ctx) {
    const inputs = Object.fromEntries(
      Object.entries(step.inputs).map(([k, v]) => [k, ctx.value(v)]),
    );
    const r = await runCall(ctx, { test: step.test, inputs, session: step.session });
    for (const [output, variable] of Object.entries(step.outputs)) {
      if (!(output in r.outputs)) {
        if (r.failed) continue;
        throw new Error(`Call Test ${step.test}: no output "${output}"`);
      }
      ctx.setVar(variable, r.outputs[output], step.options.saveScope ?? 'test');
    }
    return { children: r.results, failed: r.failed, output: r.outputs };
  },
};
