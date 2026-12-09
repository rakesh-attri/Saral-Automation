import type { UiNavigateStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiNavigateStep> = {
  type: 'ui.navigate',
  title: 'UI Navigate',
  category: 'UI',
  keywords: ['open', 'go to', 'url', 'app'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
