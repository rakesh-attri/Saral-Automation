import type { ReadFileStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<ReadFileStep> = {
  type: 'readFile',
  title: 'Read File',
  category: 'Data',
  keywords: ['file', 'url', 'text', 'download', 'read'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
