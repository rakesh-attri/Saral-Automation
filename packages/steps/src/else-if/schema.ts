import type { ElseIfStep } from '@saral/model';
export { ElseIfStepSchema as schema } from '@saral/model';

export const describe = (s: ElseIfStep): string => `Else if ${s.condition}`;
