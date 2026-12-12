import { controlOf, runStep, skippedResult, toText, type StepExecutor } from '@saral/engine';
import type { StepResult } from '@saral/engine';
import type { SwitchStep } from '@saral/model';
import { describe, schema } from './schema';

const same = (a: unknown, b: unknown) => toText(a).trim() === toText(b).trim();

/**
 * Runs the first Case with a value equal to the Switch value (compared as text, trimmed), else
 * the Default case; the other cases are reported as skipped. Output: the value.
 */
export const switchStep: StepExecutor<SwitchStep> = {
  type: 'switch',
  schema,
  describe,
  async execute(step, ctx) {
    const value = ctx.value(step.value);
    const children: StepResult[] = [];
    let ran = false;
    let failed = false;
    let control: 'break' | undefined;
    const cases = step.steps.filter((c) => c.type === 'case' || c.type === 'defaultCase');
    for (const c of cases) {
      const hit =
        !ran &&
        (c.type === 'defaultCase' ||
          (c.type === 'case' && c.values.some((v) => same(ctx.value(v), value))));
      if (!hit) {
        children.push(skippedResult(c, ran ? 'An earlier case ran' : 'Value does not match', ctx));
        continue;
      }
      ran = true;
      const r = await runStep(c, ctx);
      children.push(r);
      if (r.status === 'failed') failed = true;
      control = controlOf(r);
    }
    if (!ran) ctx.log(`Switch: no case matched ${JSON.stringify(value ?? null)}`);
    return { children, failed, output: value, ...(control ? { control } : {}) };
  },
};
