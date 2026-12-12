import type { WriteExcelStep } from '@saral/model';
export { WriteExcelStepSchema as schema } from '@saral/model';

export const describe = (s: WriteExcelStep): string =>
  `Write Excel ${s.file} [${s.sheet}] (${s.mode})`;
