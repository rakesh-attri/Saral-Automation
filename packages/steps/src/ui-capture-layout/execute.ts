import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { projectFile, type StepExecutor } from '@saral/engine';
import { LayoutBaselineSchema, toYaml, type UiCaptureLayoutStep } from '@saral/model';
import { capturePage, recordPage } from '../ui-check-layout/read';
import { describe, schema } from './schema';

/** Capture Page Layout: the record page's sections and fields → a Layout baseline file and the output. */
export const uiCaptureLayout: StepExecutor<UiCaptureLayoutStep> = {
  type: 'ui.captureLayout',
  schema,
  describe,
  async execute(step, ctx) {
    const pc = recordPage(ctx, 'Capture Page Layout');
    const { baseline, kind } = await capturePage(ctx, pc, step.waits.timeoutMs);
    const n = baseline.sections.reduce((a, s) => a + s.fields.length, 0);
    if (step.file) {
      const file = ctx.text(step.file);
      const abs = projectFile(ctx.projectRoot, file);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, toYaml(baseline, LayoutBaselineSchema, file), 'utf8');
      ctx.log(
        `Capture Page Layout: ${baseline.sections.length} section(s), ${n} field(s) → ${file}`,
      );
    } else ctx.log(`Capture Page Layout: ${baseline.sections.length} section(s), ${n} field(s)`);
    if (kind === 'dynamicForms') ctx.log('the page shows a Dynamic Forms Lightning record page');
    return { output: baseline };
  },
};
