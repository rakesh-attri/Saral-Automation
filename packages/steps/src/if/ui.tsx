import type { IfStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<IfStep> = {
  type: 'if',
  title: 'If',
  category: 'Control flow',
  keywords: ['condition', 'branch', 'when'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
