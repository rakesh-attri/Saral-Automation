import type { WaitUntilStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<WaitUntilStep> = {
  type: 'waitUntil',
  title: 'Wait until',
  category: 'Control flow',
  keywords: ['poll', 'condition', 'retry', 'wait', 'until'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
