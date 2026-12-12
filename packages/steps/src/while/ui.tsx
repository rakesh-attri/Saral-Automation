import type { WhileStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<WhileStep> = {
  type: 'while',
  title: 'While',
  category: 'Control flow',
  keywords: ['loop', 'repeat', 'until'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
