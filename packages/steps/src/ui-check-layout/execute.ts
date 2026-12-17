import { readFile } from 'node:fs/promises';
import { projectFile, type RunContext, type StepExecutor } from '@saral/engine';
import { matchLightningPage, renderedLightningPages } from '@saral/locators';
import {
  baselineFromLightningPage,
  baselineFromMeta,
  compareLayouts,
  LayoutBaselineSchema,
  parseYaml,
  type LayoutBaseline,
  type PageContext,
  type UiCheckLayoutStep,
} from '@saral/model';
import { capturePage, recordPage, recordTypeId } from './read';
import { describe, schema } from './schema';

const LAYOUT_MODE = { new: 'Create', edit: 'Edit', view: 'View' } as const;

/**
 * The Lightning record page (Dynamic Forms) to compare with: the step's `lightningPage`, else the
 * page Lightning rendered, else the current app's page assignment for the object.
 */
async function lightningPageName(
  ctx: RunContext,
  conn: string,
  step: UiCheckLayoutStep,
  pc: PageContext & { object: string },
): Promise<{ name: string; via: string }> {
  if (step.lightningPage) return { name: ctx.text(step.lightningPage).trim(), via: 'step' };
  const meta = await ctx.metadata(conn);
  const pages = (await meta.components('flexipage')).filter(
    (c) => !c.subtype || c.subtype === 'RecordPage',
  );
  const tags = await renderedLightningPages(await ctx.requirePage()).catch(() => []);
  const shown = matchLightningPage(
    tags,
    pc.object,
    pages.map((p) => p.name),
  );
  if (shown) return { name: shown, via: 'page' };
  const app = await meta.selectedApp();
  if (app) {
    const obj = pc.object.toLowerCase();
    const rt = pc.recordType ? ctx.text(pc.recordType).toLowerCase() : null;
    const list = (await meta.pageAssignments(app)).filter(
      (a) =>
        a.object.toLowerCase() === obj && !a.profile && (!a.formFactor || a.formFactor === 'Large'),
    );
    const hit =
      (rt && list.find((a) => a.recordType?.toLowerCase().split('.').pop() === rt)) ??
      list.find((a) => !a.recordType);
    if (hit) return { name: hit.page, via: `app ${app}` };
  }
  throw new Error(
    `The page shows a Lightning record page (Dynamic Forms) and Saral could not tell which one: set "Lightning page" on the step, or compare with a Layout baseline (Capture Page Layout)`,
  );
}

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
      const meta = await ctx.metadata(conn);
      if (kind === 'dynamicForms' || step.lightningPage) {
        const { name, via } = await lightningPageName(ctx, conn, step, pc);
        const lp = await meta.lightningPage(name);
        expected = baselineFromLightningPage(
          lp,
          await meta.getObject(pc.object),
          actual.mode,
          pc.recordType,
        );
        from = `the Lightning page ${name}`;
        ctx.log(`Comparing with the Lightning page ${name} (from the ${via})`);
      } else {
        const rt = await recordTypeId(ctx, conn, pc);
        const layout = await meta.layout(pc.object, LAYOUT_MODE[actual.mode], rt);
        expected = baselineFromMeta(layout, pc.recordType);
        from = `the ${pc.object} page layout (${LAYOUT_MODE[actual.mode]})`;
      }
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
