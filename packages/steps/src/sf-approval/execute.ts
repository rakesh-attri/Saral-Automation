import type { StepExecutor } from '@saral/engine';
import type { SfApprovalStep } from '@saral/model';
import { describe, schema } from './schema';

interface ApprovalResult {
  success: boolean;
  errors?: { message?: string }[] | null;
  instanceId?: string;
  instanceStatus?: string;
  newWorkitemIds?: string[];
}

/**
 * Approval: `submit` sends the record into its approval process; `approve` / `reject` act on
 * its pending work item. Output: the process instance status.
 */
export const sfApproval: StepExecutor<SfApprovalStep> = {
  type: 'sf.approval',
  schema,
  describe,
  async execute(step, ctx) {
    const { conn } = await ctx.api(step.connection);
    const recordId = ctx.text(step.recordId).trim();
    let contextId = recordId;
    if (step.action !== 'submit') {
      const q = await conn.query<{ Id: string }>(
        `SELECT Id FROM ProcessInstanceWorkitem WHERE ProcessInstance.TargetObjectId = '${recordId.replace(/'/g, '')}' ORDER BY CreatedDate DESC LIMIT 1`,
      );
      contextId = q.records[0]?.Id ?? '';
      if (!contextId)
        throw new Error(`Approval ${step.action}: ${recordId} has no pending approval`);
    }
    const actionType = { submit: 'Submit', approve: 'Approve', reject: 'Reject' }[step.action];
    const comment = step.comment ? ctx.text(step.comment) : undefined;
    const res = await conn.request<ApprovalResult[]>({
      method: 'POST',
      url: `/services/data/v${conn.version}/process/approvals`,
      body: JSON.stringify({
        requests: [{ actionType, contextId, ...(comment ? { comments: comment } : {}) }],
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const r = Array.isArray(res) ? res[0] : undefined;
    if (!r?.success)
      throw new Error(
        `Approval ${step.action} ${recordId} failed: ${(r?.errors ?? []).map((e) => e.message).join('; ') || 'no result'}`,
      );
    ctx.log(`approval ${step.action} ${recordId}: ${r.instanceStatus ?? ''}`);
    return { output: r.instanceStatus ?? null };
  },
};
