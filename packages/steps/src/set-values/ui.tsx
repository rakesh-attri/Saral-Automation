import type { SetValuesStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SetValuesStep> = {
  type: 'setValues',
  title: 'Set Values',
  category: 'Data',
  keywords: ['variable', 'assign'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
