import type { StepExecutor } from '@saral/engine';
import type { SfCreateStep } from '@saral/model';
import { errorText, type SaveResult } from '../sf-api';
import { describe, schema } from './schema';

/**
 * Creates a record through the REST API and registers it for cleanup; the new id is the step
 * output (`options.saveTo`).
 */
export const sfCreate: StepExecutor<SfCreateStep> = {
  type: 'sf.create',
  schema,
  describe,
  async execute(step, ctx) {
    const { conn } = await ctx.api(step.connection);
    const record = Object.fromEntries(
      Object.entries(step.fields).map(([k, v]) => [k, ctx.value(v)]),
    );
    const r = (await conn.sobject(step.object).create(record)) as unknown as SaveResult;
    if (!r.success || !r.id) throw new Error(`Create ${step.object} failed: ${errorText(r)}`);
    ctx.setVar('LastRecordId', r.id);
    ctx.cleanup.register(step.connection, [r.id]);
    ctx.log(`created ${step.object} ${r.id}`);
    return { output: r.id };
  },
};
