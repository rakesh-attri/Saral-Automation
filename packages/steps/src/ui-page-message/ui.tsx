import type { UiPageMessageStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiPageMessageStep> = {
  type: 'ui.pageMessage',
  title: 'Check Salesforce message',
  category: 'UI',
  keywords: [
    'toast',
    'error',
    'message',
    'notification',
    'assert',
    'save',
    'snag',
    'close',
    'page message',
  ],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
