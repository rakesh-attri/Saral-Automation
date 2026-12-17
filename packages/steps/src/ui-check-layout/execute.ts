import { readFile } from 'node:fs/promises';
import { projectFile, type StepExecutor } from '@saral/engine';
import {
  baselineFromMeta,
  compareLayouts,
  LayoutBaselineSchema,
  parseYaml,
  type LayoutBaseline,
  type UiCheckLayoutStep,
} from '@saral/model';
import { capturePage, recordPage, recordTypeId } from './read';
import { describe, schema } from './schema';

const LAYOUT_MODE = { new: 'Create', edit: 'Edit', view: 'View' } as const;

/**
 * Check Page Layout: reads the record page's sections and fields and compares them with the page
 * layout in the Metadata Cache, a Layout baseline file or a baseline in a variable. Fails with
 * every difference; output: `{ differences, actual }`.
 */
export const uiCheckLayout: StepExecutor<UiCheckLayoutStep> = {
  type: 'ui.checkLayout',
  schema,
  describe,
  async execute(step, ctx) {
    const pc = recordPage(ctx, 'Check Page Layout');
    const conn = ctx.requireActiveConnection();
    const { baseline: actual, kind } = await capturePage(ctx, pc, step.waits.timeoutMs);
    let expected: LayoutBaseline;
    let from: string;
    if (step.source === 'file') {
      if (!step.file) throw new Error('Check Page Layout needs a baseline file');
      from = ctx.text(step.file);
      const text = await readFile(projectFile(ctx.projectRoot, from), 'utf8').catch(() => {
        throw new Error(`Layout baseline ${from} not found (run Capture Page Layout first)`);
      });
      expected = parseYaml(text, LayoutBaselineSchema, from);
    } else if (step.source === 'variable') {
      if (!step.variable) throw new Error('Check Page Layout needs a variable');
      from = step.variable;
      const parsed = LayoutBaselineSchema.safeParse(ctx.value(step.variable));
      if (!parsed.success) throw new Error(`${step.variable} does not hold a page layout`);
      expected = parsed.data;
    } else {
      if (kind === 'dynamicForms')
        throw new Error(
          'The page shows a Dynamic Forms Lightning record page, not a page layout: compare it with a Layout baseline (Capture Page Layout, source "file" or "variable")',
        );
      const rt = await recordTypeId(ctx, conn, pc);
      const meta = await (await ctx.metadata(conn)).layout(pc.object, LAYOUT_MODE[actual.mode], rt);
      expected = baselineFromMeta(meta, pc.recordType);
      from = `the ${pc.object} page layout (${LAYOUT_MODE[actual.mode]})`;
    }
    if (expected.object !== pc.object)
      throw new Error(`Baseline ${from} is for ${expected.object}, the page shows ${pc.object}`);
    const differences = compareLayouts(expected, actual, {
      checks: step.checks,
      ignoreFields: step.ignoreFields.map((f) => ctx.text(f)),
    });
    const fields = actual.sections.reduce((n, s) => n + s.fields.length, 0);
    if (differences.length) {
      const list = differences.map((d) => `- ${d.message}`).join('\n');
      throw new Error(`Page layout differs from ${from} (${differences.length}):\n${list}`);
    }
    ctx.log(
      `Page layout matches ${from}: ${actual.sections.length} section(s), ${fields} field(s)`,
    );
    return { output: { differences, actual } };
  },
};
