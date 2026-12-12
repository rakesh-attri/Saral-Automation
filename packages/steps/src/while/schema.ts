import type { WhileStep } from '@saral/model';
export { WhileStepSchema as schema } from '@saral/model';

export const describe = (s: WhileStep): string => `While ${s.condition} (max ${s.maxIterations})`;
