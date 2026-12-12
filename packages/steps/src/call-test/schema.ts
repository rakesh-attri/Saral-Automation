import type { CallTestStep } from '@saral/model';
export { CallTestStepSchema as schema } from '@saral/model';

export const describe = (s: CallTestStep): string => `Call ${s.test}`;
