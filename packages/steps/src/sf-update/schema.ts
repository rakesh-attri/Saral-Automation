import type { SfUpdateStep } from '@saral/model';
export { SfUpdateStepSchema as schema } from '@saral/model';

export const describe = (s: SfUpdateStep): string =>
  `Update ${s.object} ${s.recordId} (${Object.keys(s.fields).join(', ')}) via ${s.connection}`;
