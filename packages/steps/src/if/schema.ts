import type { IfStep } from '@saral/model';
export { IfStepSchema as schema } from '@saral/model';

export const describe = (s: IfStep): string => `If ${s.condition}`;
