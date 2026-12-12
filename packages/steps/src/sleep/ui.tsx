import type { SleepStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SleepStep> = {
  type: 'sleep',
  title: 'Sleep',
  category: 'Control flow',
  keywords: ['pause', 'delay', 'wait', 'time'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
