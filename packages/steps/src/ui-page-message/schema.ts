import type { UiPageMessageStep } from '@saral/model';
export { UiPageMessageStepSchema as schema } from '@saral/model';

const SOURCE = { toast: 'toast', pageError: 'Salesforce error' } as const;

/** `Check Salesforce message: toast contains "was created"`, `… close Salesforce error`. */
export const describe = (s: UiPageMessageStep): string => {
  const what = SOURCE[s.source];
  if (s.action === 'close') return `Check Salesforce message: close ${what}`;
  if (s.action === 'read') return `Check Salesforce message: read ${what}`;
  return `Check Salesforce message: ${what} ${s.op}${s.expected !== undefined ? ` "${s.expected}"` : ''}`;
};
