import type { StepExecutor } from '@saral/engine';
import type { SfQueryStep } from '@saral/model';
import { plainRecords } from '../sf-api';
import { describe, schema } from './schema';

/** Runs SOQL (all pages); output is the list of records, e.g. `{rows.0.Status}`, `{Count(rows)}`. */
export const sfQuery: StepExecutor<SfQueryStep> = {
  type: 'sf.query',
  schema,
  describe,
  async execute(step, ctx) {
    const { conn } = await ctx.api(step.connection);
    const soql = ctx.text(step.soql);
    const res = await conn.query(soql, { autoFetch: true, maxFetch: 50_000 });
    const rows = plainRecords(res.records) as Record<string, unknown>[];
    ctx.log(`${rows.length} row(s): ${soql}`);
    return { output: rows };
  },
};
