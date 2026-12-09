import type { UiOnScreenStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiOnScreenStep> = {
  type: 'ui.onScreen',
  title: 'UI On Screen',
  category: 'UI',
  keywords: ['page', 'screen'],
  Summary: ({ step }) => (
    <span>
      {describe(step)} <small>({step.connection})</small>
    </span>
  ),
};
