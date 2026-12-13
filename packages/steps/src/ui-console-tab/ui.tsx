import type { UiConsoleTabStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiConsoleTabStep> = {
  type: 'ui.consoleTab',
  title: 'Console Tab',
  category: 'UI',
  keywords: ['console', 'workspace', 'tab', 'subtab', 'open', 'switch', 'close'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
