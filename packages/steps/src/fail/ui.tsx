import type { FailStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<FailStep> = {
  type: 'fail',
  title: 'Fail',
  category: 'Control flow',
  keywords: ['error', 'stop', 'abort'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
