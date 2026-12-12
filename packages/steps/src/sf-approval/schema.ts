import type { SfApprovalStep } from '@saral/model';
export { SfApprovalStepSchema as schema } from '@saral/model';

export const describe = (s: SfApprovalStep): string =>
  `Approval ${s.action} ${s.recordId} via ${s.connection}`;
