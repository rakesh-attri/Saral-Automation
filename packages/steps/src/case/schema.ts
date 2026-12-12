import type { CaseStep } from '@saral/model';
export { CaseStepSchema as schema } from '@saral/model';

export const describe = (s: CaseStep): string => `Case ${s.values.join(', ')}`;
