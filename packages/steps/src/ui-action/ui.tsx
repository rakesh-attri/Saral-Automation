import type { UiActionStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiActionStep> = {
  type: 'ui.action',
  title: 'UI Action',
  category: 'UI',
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
