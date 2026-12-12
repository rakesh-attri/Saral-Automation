import type { SfRegisterCleanupStep } from '@saral/model';
export { SfRegisterCleanupStepSchema as schema } from '@saral/model';

export const describe = (s: SfRegisterCleanupStep): string =>
  `Register ${s.ids} for cleanup via ${s.connection}`;
