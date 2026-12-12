import type { SfConvertLeadStep } from '@saral/model';
export { SfConvertLeadStepSchema as schema } from '@saral/model';

export const describe = (s: SfConvertLeadStep): string =>
  `Convert Lead ${s.leadId} via ${s.connection}`;
