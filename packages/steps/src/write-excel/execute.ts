import { truthy, writeRows, type StepExecutor } from '@saral/engine';
import type { WriteExcelStep } from '@saral/model';
import { asRecords, evalWith } from '../control/block';
import { describe, schema } from './schema';

/**
 * Write Excel: `replace` the sheet with the rows, `append` them, or `update` the existing rows
 * where `where` is true with the first record's values. Output: rows written or updated.
 */
export const writeExcel: StepExecutor<WriteExcelStep> = {
  type: 'writeExcel',
  schema,
  describe,
  async execute(step, ctx) {
    const rows = asRecords(ctx.value(step.rows), 'Write Excel');
    const where = step.where;
    if (step.mode === 'update' && !where)
      throw new Error('Write Excel update needs "Update where"');
    const file = ctx.text(step.file);
    const n = await writeRows(
      ctx.projectRoot,
      file,
      ctx.text(step.sheet),
      rows,
      step.mode,
      where ? (row) => truthy(evalWith(ctx, row, where)) : undefined,
    );
    ctx.log(`Write Excel ${file}: ${n} row(s) ${step.mode === 'update' ? 'updated' : 'written'}`);
    return { output: n };
  },
};
