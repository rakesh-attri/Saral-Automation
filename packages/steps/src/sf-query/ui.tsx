import type { SfQueryStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfQueryStep> = {
  type: 'sf.query',
  title: 'Salesforce Query',
  category: 'Salesforce API',
  keywords: ['soql', 'select', 'api'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
