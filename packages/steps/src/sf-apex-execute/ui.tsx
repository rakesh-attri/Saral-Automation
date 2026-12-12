import type { SfApexExecuteStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfApexExecuteStep> = {
  type: 'sf.apexExecute',
  title: 'Apex Execute',
  category: 'Salesforce API',
  keywords: ['anonymous', 'apex', 'debug', 'log', 'code'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
