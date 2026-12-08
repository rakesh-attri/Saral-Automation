import type { SfCreateStep } from '@saral/model';
export { SfCreateStepSchema as schema } from '@saral/model';

export const describe = (s: SfCreateStep): string =>
  `Create ${s.object} (${Object.keys(s.fields).join(', ')}) via ${s.connection}`;
