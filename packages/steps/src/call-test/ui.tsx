import type { CallTestStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<CallTestStep> = {
  type: 'callTest',
  title: 'Call Test',
  category: 'Control flow',
  keywords: ['reusable', 'call', 'invoke', 'test'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
