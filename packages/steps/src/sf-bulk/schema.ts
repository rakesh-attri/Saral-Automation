import type { SfBulkStep } from '@saral/model';
export { SfBulkStepSchema as schema } from '@saral/model';

export const describe = (s: SfBulkStep): string =>
  `Bulk ${s.operation} ${s.object} via ${s.connection}`;
