import type { ElseStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<ElseStep> = {
  type: 'else',
  title: 'Else',
  category: 'Control flow',
  keywords: ['branch', 'otherwise'],
  Summary: () => <span>{describe()}</span>,
};
