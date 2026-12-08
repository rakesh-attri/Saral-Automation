import type { SfDeleteStep } from '@saral/model';
export { SfDeleteStepSchema as schema } from '@saral/model';

export const describe = (s: SfDeleteStep): string => `Delete ${s.object} ${s.ids}`;
