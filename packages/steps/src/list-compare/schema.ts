import type { ListCompareStep } from '@saral/model';
export { ListCompareStepSchema as schema } from '@saral/model';

export const describe = (s: ListCompareStep): string =>
  `List Compare ${s.actual} with ${s.expected} (${s.mode})`;
