import type { StepExecutor } from '@saral/engine';
import type { SfUpdateStep } from '@saral/model';
import { errorText, type SaveResult } from '../sf-api';
import { describe, schema } from './schema';

/** Updates one record's fields through the REST API. Output: the record id. */
export const sfUpdate: StepExecutor<SfUpdateStep> = {
  type: 'sf.update',
  schema,
  describe,
  async execute(step, ctx) {
    const { conn } = await ctx.api(step.connection);
    const id = ctx.text(step.recordId).trim();
    if (!id) throw new Error(`Update ${step.object}: the record id is empty`);
    const record = Object.fromEntries(
      Object.entries(step.fields).map(([k, v]) => [k, ctx.value(v)]),
    );
    const r = (await conn
      .sobject(step.object)
      .update({ Id: id, ...record })) as unknown as SaveResult;
    if (!r.success) throw new Error(`Update ${step.object} ${id} failed: ${errorText(r)}`);
    ctx.log(`updated ${step.object} ${id} (${Object.keys(record).join(', ')})`);
    return { output: id };
  },
};
