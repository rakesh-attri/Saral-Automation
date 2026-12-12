import type { SfBulkStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfBulkStep> = {
  type: 'sf.bulk',
  title: 'Bulk Load',
  category: 'Salesforce API',
  keywords: ['bulk', 'load', 'insert', 'upsert', 'delete', 'many'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
