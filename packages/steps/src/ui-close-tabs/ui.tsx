import type { UiCloseTabsStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiCloseTabsStep> = {
  type: 'ui.closeTabs',
  title: 'Close Console Tabs',
  category: 'UI',
  keywords: ['console', 'workspace', 'tab', 'subtab', 'close', 'clean'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
