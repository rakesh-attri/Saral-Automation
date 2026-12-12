import type { WriteExcelStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<WriteExcelStep> = {
  type: 'writeExcel',
  title: 'Write Excel',
  category: 'Data',
  keywords: ['excel', 'xlsx', 'export', 'results', 'write'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
