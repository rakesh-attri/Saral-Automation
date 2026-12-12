import type { ListCompareStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<ListCompareStep> = {
  type: 'listCompare',
  title: 'List Compare',
  category: 'Assertions',
  keywords: ['compare', 'list', 'rows', 'diff', 'table'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
