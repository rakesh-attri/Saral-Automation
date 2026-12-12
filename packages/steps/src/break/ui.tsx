import type { BreakStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<BreakStep> = {
  type: 'break',
  title: 'Break',
  category: 'Control flow',
  keywords: ['loop', 'exit', 'stop'],
  Summary: () => <span>{describe()}</span>,
};
