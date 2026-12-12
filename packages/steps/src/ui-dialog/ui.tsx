import type { UiDialogStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiDialogStep> = {
  type: 'ui.dialog',
  title: 'Handle Dialog',
  category: 'UI',
  keywords: ['alert', 'confirm', 'prompt', 'popup', 'accept', 'dismiss'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
