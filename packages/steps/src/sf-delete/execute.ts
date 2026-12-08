import type { StepExecutor } from '@saral/engine';
import type { SfDeleteStep } from '@saral/model';
import { errorText, idList, type SaveResult } from '../sf-api';
import { describe, schema } from './schema';

export const sfDelete: StepExecutor<SfDeleteStep> = {
  type: 'sf.delete',
  schema,
  describe,
  async execute(step, ctx) {
    const ids = idList(ctx.value(step.ids));
    if (ids.length === 0) throw new Error(`No ${step.object} ids to delete ("${step.ids}")`);
    const { conn } = await ctx.api(step.connection);
    const res = (await conn.sobject(step.object).destroy(ids)) as unknown as
      SaveResult | SaveResult[];
    const failed = (Array.isArray(res) ? res : [res]).filter((r) => !r.success);
    if (failed.length)
      throw new Error(`Delete ${step.object} failed: ${failed.map(errorText).join('; ')}`);
    ctx.log(`deleted ${step.object} ${ids.join(', ')}`);
    return { output: ids };
  },
};
