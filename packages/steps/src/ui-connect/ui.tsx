import type { UiConnectStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiConnectStep> = {
  type: 'ui.connect',
  title: 'UI Connect',
  category: 'UI',
  keywords: ['login', 'browser'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
