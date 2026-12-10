import type { WaitUntilStep } from '@saral/model';
export { WaitUntilStepSchema as schema } from '@saral/model';

export const describe = (s: WaitUntilStep): string =>
  `Wait until ${s.condition} (${s.attempts} × ${s.intervalMs} ms)`;
