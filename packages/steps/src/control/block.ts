import type { RunContext, StepOutcome } from '@saral/engine';
import type { Step } from '@saral/model';

/**
 * Runs a container's children in a fresh group frame (values stored at `group` scope end with
 * it) and passes a Break up to the enclosing loop.
 */
export async function runBlock(ctx: RunContext, steps: Step[]): Promise<StepOutcome> {
  ctx.vars.pushFrame('group');
  try {
    const r = await ctx.runSteps(steps);
    return { children: r.results, failed: r.failed, ...(r.control ? { control: r.control } : {}) };
  } finally {
    ctx.vars.popFrame('group');
  }
}

/** A value as a list: arrays as they are, empty → [], text split on `;`, anything else → [it]. */
export function asList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v === null || v === undefined || v === '') return [];
  if (typeof v === 'string') return v.split(';').map((x) => x.trim());
  return [v];
}

/** A value as a list of records (one record → [it]); anything else fails with `what`. */
export function asRecords(v: unknown, what: string): Record<string, unknown>[] {
  const list = v && typeof v === 'object' && !Array.isArray(v) ? [v] : asList(v);
  return list.map((r, i) => {
    if (!r || typeof r !== 'object' || Array.isArray(r))
      throw new Error(`${what}: item ${i + 1} is not a record`);
    return r as Record<string, unknown>;
  });
}

/** Evaluates `expr` with `vars` visible (a row's columns), in a group frame of its own. */
export function evalWith(ctx: RunContext, vars: Record<string, unknown>, expr: string): unknown {
  ctx.vars.pushFrame('group', vars);
  try {
    return ctx.value(expr);
  } finally {
    ctx.vars.popFrame('group');
  }
}
