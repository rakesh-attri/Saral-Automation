import type { GroupStep } from '@saral/model';
import type { StepUi } from '../types';

export const ui: StepUi<GroupStep> = {
  type: 'group',
  title: 'Group',
  category: 'Control flow',
  keywords: ['container', 'block'],
  Summary: ({ step }) => <span>Group {step.name}</span>,
};
