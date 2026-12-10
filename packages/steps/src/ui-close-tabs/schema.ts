import type { UiCloseTabsStep } from '@saral/model';
export { UiCloseTabsStepSchema as schema } from '@saral/model';

export const describe = (s: UiCloseTabsStep): string =>
  `Close console ${s.scope === 'all' ? 'tabs' : 'sub-tabs'}`;
