import type { SfReadStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfReadStep> = {
  type: 'sf.read',
  title: 'Salesforce Read',
  category: 'Salesforce API',
  keywords: ['get', 'retrieve', 'record', 'api', 'assert'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
