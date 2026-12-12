import type { UiFillFieldsStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiFillFieldsStep> = {
  type: 'ui.fillFields',
  title: 'Fill Fields',
  category: 'UI',
  keywords: ['data', 'row', 'form', 'fields', 'set'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
