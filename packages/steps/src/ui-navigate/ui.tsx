import type { UiNavigateStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiNavigateStep> = {
  type: 'ui.navigate',
  title: 'UI Navigate',
  category: 'UI',
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
