import type { FailStep } from '@saral/model';
export { FailStepSchema as schema } from '@saral/model';

export const describe = (s: FailStep): string => `Fail: ${s.message}`;
