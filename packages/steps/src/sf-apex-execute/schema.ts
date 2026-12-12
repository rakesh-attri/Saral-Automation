import type { SfApexExecuteStep } from '@saral/model';
export { SfApexExecuteStepSchema as schema } from '@saral/model';

export const describe = (s: SfApexExecuteStep): string => `Apex Execute via ${s.connection}`;
