import type { CaseStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<CaseStep> = {
  type: 'case',
  title: 'Case',
  category: 'Control flow',
  keywords: ['switch', 'branch', 'value'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
