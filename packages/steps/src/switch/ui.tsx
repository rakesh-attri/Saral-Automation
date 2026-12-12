import type { SwitchStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SwitchStep> = {
  type: 'switch',
  title: 'Switch',
  category: 'Control flow',
  keywords: ['case', 'select', 'branch'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
