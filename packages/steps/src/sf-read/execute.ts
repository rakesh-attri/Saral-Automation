import { assertValue, type StepExecutor } from '@saral/engine';
import type { SfReadStep } from '@saral/model';
import { plainRecords } from '../sf-api';
import { describe, schema } from './schema';

/**
 * Reads one record by id (the listed fields, or all) and checks `expect` (field → expected value,
 * equals). Output: the record.
 */
export const sfRead: StepExecutor<SfReadStep> = {
  type: 'sf.read',
  schema,
  describe,
  async execute(step, ctx) {
    const { conn } = await ctx.api(step.connection);
    const id = ctx.text(step.recordId).trim();
    if (!id) throw new Error(`Read ${step.object}: the record id is empty`);
    const fields = [...new Set([...step.fields, ...Object.keys(step.expect)])];
    const raw: unknown = await conn
      .sobject(step.object)
      .retrieve(id, fields.length ? { fields } : {});
    const record = plainRecords(raw) as Record<string, unknown>;
    for (const [field, expr] of Object.entries(step.expect)) {
      const key = Object.keys(record).find((k) => k.toLowerCase() === field.toLowerCase());
      if (!key) throw new Error(`Read ${step.object} ${id}: no field ${field} in the record`);
      assertValue(record[key], 'equals', ctx.value(expr), `${step.object}.${field}`);
    }
    ctx.log(`read ${step.object} ${id}`);
    return { output: record };
  },
};
