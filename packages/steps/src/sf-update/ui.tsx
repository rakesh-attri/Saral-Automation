import type { SfUpdateStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfUpdateStep> = {
  type: 'sf.update',
  title: 'Salesforce Update',
  category: 'Salesforce API',
  keywords: ['edit', 'record', 'api'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
