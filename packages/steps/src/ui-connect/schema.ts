import type { UiConnectStep } from '@saral/model';
export { UiConnectStepSchema as schema } from '@saral/model';

export const describe = (s: UiConnectStep): string => `Connect to ${s.connection}`;
