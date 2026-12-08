import type { SfQueryStep } from '@saral/model';
export { SfQueryStepSchema as schema } from '@saral/model';

export const describe = (s: SfQueryStep): string => `Query ${s.soql}`;
