import type { UiPageMessageStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiPageMessageStep> = {
  type: 'ui.pageMessage',
  title: 'Page Message',
  category: 'UI',
  keywords: ['toast', 'error', 'message', 'notification', 'assert', 'save'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
