import type { UiPageMessageStep } from '@saral/model';
export { UiPageMessageStepSchema as schema } from '@saral/model';

export const describe = (s: UiPageMessageStep): string =>
  `Page message: ${s.source === 'toast' ? 'toast' : 'page error'} ${s.op}${s.expected !== undefined ? ` "${s.expected}"` : ''}`;
