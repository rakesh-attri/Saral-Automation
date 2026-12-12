import type { UiFillFieldsStep } from '@saral/model';
export { UiFillFieldsStepSchema as schema } from '@saral/model';

export const describe = (s: UiFillFieldsStep): string => `Fill fields from ${s.row}`;
