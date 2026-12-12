import type { ElseIfStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<ElseIfStep> = {
  type: 'elseIf',
  title: 'Else if',
  category: 'Control flow',
  keywords: ['condition', 'branch', 'elif'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
