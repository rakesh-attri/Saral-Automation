import type { UiDialogStep } from '@saral/model';
export { UiDialogStepSchema as schema } from '@saral/model';

export const describe = (s: UiDialogStep): string =>
  `${s.response === 'accept' ? 'Accept' : 'Dismiss'} the next dialog${
    s.expectedMessage !== undefined ? ` "${s.expectedMessage}"` : ''
  }`;
