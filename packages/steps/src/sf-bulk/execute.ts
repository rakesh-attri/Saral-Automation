import type { StepExecutor } from '@saral/engine';
import type { SfBulkStep } from '@saral/model';
import { asList } from '../control/block';
import { plainRecords } from '../sf-api';
import { describe, schema } from './schema';

/**
 * Bulk Load (Bulk API 2.0): loads a list of records and waits for the job. Inserted records are
 * registered for cleanup. Any failed record fails the step unless `allowPartial`. Output:
 * `{ ids, successful, failed }`.
 */
export const sfBulk: StepExecutor<SfBulkStep> = {
  type: 'sf.bulk',
  schema,
  describe,
  async execute(step, ctx) {
    const { conn } = await ctx.api(step.connection);
    const list = asList(plainRecords(ctx.value(step.records)));
    const records = list.map((r, i) => {
      if (typeof r === 'string' && step.operation === 'delete') return { Id: r };
      if (!r || typeof r !== 'object' || Array.isArray(r))
        throw new Error(`Bulk Load: item ${i + 1} is not a record`);
      const rec = r as Record<string, unknown>;
      if (step.operation === 'delete') return { Id: rec['Id'] ?? rec['id'] };
      return rec;
    });
    if (records.length === 0) {
      ctx.log('Bulk Load: no records');
      return { output: { ids: [], successful: [], failed: [] } };
    }
    if (step.operation === 'upsert' && !step.externalIdField)
      throw new Error('Bulk Load upsert needs an External ID field');
    const res = await conn.bulk2.loadAndWaitForResults({
      object: step.object,
      operation: step.operation,
      ...(step.externalIdField ? { externalIdFieldName: step.externalIdField } : {}),
      input: records as never,
      pollTimeout: Math.max(60_000, step.waits.timeoutMs - 5_000),
      pollInterval: 2_000,
    });
    const successful = res.successfulResults as Record<string, unknown>[];
    const failed = res.failedResults as Record<string, unknown>[];
    const ids = successful.map((r) => String(r['sf__Id'] ?? '')).filter(Boolean);
    if (step.operation === 'insert') ctx.cleanup.register(step.connection, ids);
    if (step.operation === 'upsert')
      ctx.cleanup.register(
        step.connection,
        successful
          .filter((r) => String(r['sf__Created']) === 'true')
          .map((r) => String(r['sf__Id'])),
      );
    ctx.log(
      `bulk ${step.operation} ${step.object}: ${successful.length} ok, ${failed.length} failed`,
    );
    const output = { ids, successful, failed };
    if (failed.length && !step.allowPartial)
      throw new Error(
        `Bulk ${step.operation} ${step.object}: ${failed.length} of ${records.length} failed (first: ${String(failed[0]?.['sf__Error'] ?? '')})`,
      );
    return { output };
  },
};
