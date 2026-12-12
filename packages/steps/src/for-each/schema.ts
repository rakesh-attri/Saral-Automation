import type { ForEachStep } from '@saral/model';
export { ForEachStepSchema as schema } from '@saral/model';

export const describe = (s: ForEachStep): string =>
  `For Each ${s.as} in ${s.over.kind === 'list' ? s.over.expr : s.over.kind === 'query' ? s.over.soql : s.over.file}`;
