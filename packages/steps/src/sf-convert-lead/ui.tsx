import type { SfConvertLeadStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfConvertLeadStep> = {
  type: 'sf.convertLead',
  title: 'Convert Lead',
  category: 'Salesforce API',
  keywords: ['lead', 'convert', 'account', 'contact', 'opportunity'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
