import type { UiCaptureLayoutStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<UiCaptureLayoutStep> = {
  type: 'ui.captureLayout',
  title: 'Capture Page Layout',
  category: 'UI',
  keywords: ['layout', 'baseline', 'sections', 'fields', 'record page', 'snapshot'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
