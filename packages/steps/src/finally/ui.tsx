import type { FinallyStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<FinallyStep> = {
  type: 'finally',
  title: 'Finally',
  category: 'Control flow',
  keywords: ['cleanup', 'always', 'teardown'],
  Summary: () => <span>{describe()}</span>,
};
