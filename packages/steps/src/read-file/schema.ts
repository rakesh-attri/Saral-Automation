import type { ReadFileStep } from '@saral/model';
export { ReadFileStepSchema as schema } from '@saral/model';

export const describe = (s: ReadFileStep): string => `Read ${s.source}`;
