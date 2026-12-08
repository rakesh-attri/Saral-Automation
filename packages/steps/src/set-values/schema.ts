import type { SetValuesStep } from '@saral/model';
export { SetValuesStepSchema as schema } from '@saral/model';

export const describe = (s: SetValuesStep): string =>
  `Set ${s.values.map((v) => `${v.name}${v.scope === 'test' ? '' : ` (${v.scope})`} = "${v.expr}"`).join(', ')}`;
