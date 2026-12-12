import type { DefaultCaseStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<DefaultCaseStep> = {
  type: 'defaultCase',
  title: 'Default case',
  category: 'Control flow',
  keywords: ['switch', 'otherwise', 'branch'],
  Summary: () => <span>{describe()}</span>,
};
