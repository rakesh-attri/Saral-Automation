import type { SfDeleteStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfDeleteStep> = {
  type: 'sf.delete',
  title: 'Salesforce Delete',
  category: 'Salesforce API',
  keywords: ['remove', 'record', 'api'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
