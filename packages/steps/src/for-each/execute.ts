import { groupResult, loadRows, toText, truthy, type StepExecutor } from '@saral/engine';
import type { RunContext, StepResult } from '@saral/engine';
import type { ForEachStep } from '@saral/model';
import { plainRecords } from '../sf-api';
import { asList, evalWith } from '../control/block';
import { describe, schema } from './schema';

/** The items For Each runs over. */
export async function forEachItems(step: ForEachStep, ctx: RunContext): Promise<unknown[]> {
  const src = step.over;
  switch (src.kind) {
    case 'list':
      return asList(ctx.value(src.expr));
    case 'query': {
      const { conn } = await ctx.api(src.connection);
      const res = await conn.query(ctx.text(src.soql), { autoFetch: true, maxFetch: 50_000 });
      return plainRecords(res.records) as unknown[];
    }
    case 'data': {
      const { filter } = src;
      const file = {
        file: ctx.text(src.file),
        ...(src.sheet ? { sheet: src.sheet } : {}),
        ...(src.range ? { range: src.range } : {}),
      };
      return loadRows(
        ctx.projectRoot,
        file,
        filter ? (row) => truthy(evalWith(ctx, row, filter)) : undefined,
      );
    }
  }
}

const preview = (v: unknown) => {
  const t =
    v && typeof v === 'object'
      ? Object.entries(v)
          .slice(0, 2)
          .map(([k, x]) => `${k}=${toText(x)}`)
          .join(', ')
      : toText(v);
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
};

/**
 * Runs its steps once per item (list expression, SOQL rows or data file rows), with the item in
 * `as` and its 0-based index in `indexAs` (group scope of the iteration). One result per
 * iteration; a failed iteration stops the loop unless the error mode is `continue`; Break ends
 * it. Output: the item count that ran.
 */
export const forEach: StepExecutor<ForEachStep> = {
  type: 'forEach',
  schema,
  describe,
  async execute(step, ctx) {
    const items = await forEachItems(step, ctx);
    ctx.log(`For Each: ${items.length} item${items.length === 1 ? '' : 's'}`);
    const children: StepResult[] = [];
    let failed = false;
    let ran = 0;
    for (const [i, item] of items.entries()) {
      const started = new Date();
      ctx.vars.pushFrame('group', {
        [step.as]: item,
        ...(step.indexAs ? { [step.indexAs]: i } : {}),
      });
      let out;
      try {
        out = await ctx.runSteps(step.steps);
      } finally {
        ctx.vars.popFrame('group');
      }
      ran++;
      children.push(
        groupResult(
          `${step.id}#${i + 1}`,
          'iteration',
          ctx.redact(`Iteration ${i + 1}: ${step.as} = ${preview(item)}`),
          started,
          out,
        ),
      );
      if (out.failed) {
        failed = true;
        if (ctx.onError !== 'continue') break;
      }
      if (out.control === 'break') break;
    }
    return { children, failed, output: ran };
  },
};
