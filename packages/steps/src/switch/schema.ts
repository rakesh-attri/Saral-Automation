import type { SwitchStep } from '@saral/model';
export { SwitchStepSchema as schema } from '@saral/model';

export const describe = (s: SwitchStep): string => `Switch ${s.value}`;
