import type { UiWindowStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiWindowStep> = {
  type: 'ui.window',
  title: 'UI Window',
  category: 'UI',
  keywords: ['tab', 'window', 'popup', 'switch', 'close', 'maximize', 'newest'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
