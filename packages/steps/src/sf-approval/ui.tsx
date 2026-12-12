import type { SfApprovalStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfApprovalStep> = {
  type: 'sf.approval',
  title: 'Approval',
  category: 'Salesforce API',
  keywords: ['approve', 'reject', 'submit', 'process'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
