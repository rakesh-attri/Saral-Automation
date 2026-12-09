import type { SfCreateStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfCreateStep> = {
  type: 'sf.create',
  title: 'Salesforce Create',
  category: 'Salesforce API',
  keywords: ['insert', 'record', 'api'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
