import type { AssertStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<AssertStep> = {
  type: 'assert',
  title: 'Assert',
  category: 'Assertions',
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
