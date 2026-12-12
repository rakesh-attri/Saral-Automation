import type { SfReadStep } from '@saral/model';
export { SfReadStepSchema as schema } from '@saral/model';

export const describe = (s: SfReadStep): string =>
  `Read ${s.object} ${s.recordId} via ${s.connection}`;
