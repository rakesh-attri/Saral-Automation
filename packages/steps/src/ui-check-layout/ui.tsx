import type { UiCheckLayoutStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiCheckLayoutStep> = {
  type: 'ui.checkLayout',
  title: 'Check Page Layout',
  category: 'Assertions',
  keywords: ['layout', 'sections', 'field order', 'required', 'read-only', 'baseline', 'assert'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
