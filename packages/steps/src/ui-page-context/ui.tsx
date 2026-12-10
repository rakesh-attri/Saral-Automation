import type { UiPageContextStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiPageContextStep> = {
  type: 'ui.pageContext',
  title: 'UI Page Context',
  category: 'UI',
  keywords: ['page', 'screen'],
  Summary: ({ step }) => (
    <span>
      {describe(step)} <small>({step.connection})</small>
    </span>
  ),
};
