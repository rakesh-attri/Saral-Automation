import type { SfRegisterCleanupStep } from '@saral/model';
import type { StepUi } from '../types';
import { describe } from './schema';

export const ui: StepUi<SfRegisterCleanupStep> = {
  type: 'sf.registerCleanup',
  title: 'Register Cleanup',
  category: 'Salesforce API',
  keywords: ['cleanup', 'delete', 'after', 'teardown'],
  Summary: ({ step }) => <span>{describe(step)}</span>,
};
