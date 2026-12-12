import type { ForEachStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<ForEachStep> = {
  type: 'forEach',
  title: 'For Each',
  category: 'Control flow',
  keywords: ['loop', 'iterate', 'list', 'rows', 'query', 'data'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
