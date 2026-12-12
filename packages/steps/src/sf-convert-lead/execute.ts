import type { StepExecutor } from '@saral/engine';
import type { SfConvertLeadStep } from '@saral/model';
import { describe, schema } from './schema';

/**
 * Converts a Lead through the SOAP API. The new Account, Contact and Opportunity are registered
 * for cleanup. Output: `{ accountId, contactId, opportunityId }`.
 */
export const sfConvertLead: StepExecutor<SfConvertLeadStep> = {
  type: 'sf.convertLead',
  schema,
  describe,
  async execute(step, ctx) {
    const { conn } = await ctx.api(step.connection);
    const leadId = ctx.text(step.leadId).trim();
    let status = step.convertedStatus ? ctx.text(step.convertedStatus) : '';
    if (!status) {
      const q = await conn.query<{ MasterLabel: string }>(
        'SELECT MasterLabel FROM LeadStatus WHERE IsConverted = true ORDER BY SortOrder LIMIT 1',
      );
      status = q.records[0]?.MasterLabel ?? '';
      if (!status) throw new Error('Convert Lead: the org has no converted Lead status');
    }
    const r = await conn.soap.convertLead({
      leadId,
      convertedStatus: status,
      doNotCreateOpportunity: !step.createOpportunity,
    });
    if (!r.success)
      throw new Error(
        `Convert Lead ${leadId} failed: ${(r.errors ?? []).map((e) => (e as { message?: string }).message ?? String(e)).join('; ')}`,
      );
    const out = {
      accountId: r.accountId ?? null,
      contactId: r.contactId ?? null,
      opportunityId: r.opportunityId ?? null,
    };
    // Registered parents first, so the reverse-order cleanup deletes children first.
    ctx.cleanup.register(
      step.connection,
      [out.accountId, out.contactId, out.opportunityId].filter((x): x is string => !!x),
    );
    ctx.log(`converted Lead ${leadId} (${status})`);
    return { output: out };
  },
};
