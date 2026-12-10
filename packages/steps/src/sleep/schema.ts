import type { SleepStep } from '@saral/model';
export { SleepStepSchema as schema } from '@saral/model';

export const describe = (s: SleepStep): string => `Sleep ${s.ms} ms`;
