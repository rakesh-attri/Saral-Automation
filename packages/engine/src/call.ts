import { isPasswordVariable, type TestCase } from '@saral/model';
import type { RunContext } from './context';
import { projectFile } from './data';
import { loadTestCase } from './project';
import type { StepsOutcome } from './runner';

/** Deepest Call Test nesting (a test that calls itself ends here). */
export const MAX_CALL_DEPTH = 20;

export interface CallOptions {
  /** Project-relative path of the called test. */
  test: string;
  /** Input name → value (already evaluated). */
  inputs: Record<string, unknown>;
  session: 'shared' | 'new';
}

export interface CallOutcome extends StepsOutcome {
  /** Declared outputs of the called test, read when it ended. */
  outputs: Record<string, unknown>;
  called: TestCase;
}

/**
 * Runs a Reusable test inside the caller's run: its inputs (given, else declared defaults) and
 * its own parameters go into a fresh `reusable` frame that hides the caller's group and step
 * values; the called test's steps run with its own error mode; its declared outputs are read from
 * that frame (or the test scope) when it ends. `session: shared` reuses the caller's browsers and
 * API sessions; `new` opens its own and closes them afterwards.
 */
export async function runCall(ctx: RunContext, opts: CallOptions): Promise<CallOutcome> {
  if (ctx.callDepth >= MAX_CALL_DEPTH)
    throw new Error(`Call Test ${opts.test}: calls nested deeper than ${MAX_CALL_DEPTH}`);
  const called = await loadTestCase(projectFile(ctx.projectRoot, opts.test), ctx.projectRoot);
  const declared = called.inputs ?? {};
  const unknown = Object.keys(opts.inputs).filter((n) => !(n in declared));
  if (unknown.length)
    throw new Error(`Call Test ${opts.test}: no input ${unknown.map((n) => `"${n}"`).join(', ')}`);
  const frame: Record<string, unknown> = {};
  for (const [name, input] of Object.entries(declared)) {
    if (name in opts.inputs) frame[name] = opts.inputs[name];
    else if (input.default !== undefined && !isPasswordVariable(input.default))
      frame[name] = input.default;
    else if (input.required)
      throw new Error(`Call Test ${opts.test}: required input "${name}" is not given`);
  }
  for (const [k, v] of Object.entries(called.parameters ?? {}))
    if (!(k in frame) && !isPasswordVariable(v)) frame[k] = v;

  const child = ctx.child(called, { testPath: opts.test, session: opts.session });
  ctx.log(`call ${opts.test} (${opts.session} session)`);
  ctx.vars.pushFrame('reusable', frame);
  try {
    const out = await child.runSteps(called.steps);
    const outputs: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const name of called.outputs ?? []) {
      const v = ctx.vars.get(name);
      if (v === undefined) missing.push(name);
      else outputs[name] = v;
    }
    if (missing.length && !out.failed)
      throw new Error(
        `Call Test ${opts.test}: output ${missing.map((n) => `"${n}"`).join(', ')} was not set`,
      );
    return { ...out, outputs, called };
  } finally {
    ctx.vars.popFrame('reusable');
    if (opts.session === 'new') await child.close();
  }
}
