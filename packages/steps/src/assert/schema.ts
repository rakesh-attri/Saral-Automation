import type { AssertStep } from '@saral/model';
export { AssertStepSchema as schema } from '@saral/model';

export const describe = (s: AssertStep): string =>
  s.message ?? `Assert ${s.actual} ${s.op}${s.expected !== undefined ? ` "${s.expected}"` : ''}`;
