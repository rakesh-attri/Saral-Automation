import type { UiConsoleTabStep } from '@saral/model';
export { UiConsoleTabStepSchema as schema } from '@saral/model';

export const describe = (s: UiConsoleTabStep): string => {
  const what = s.subtab ? 'sub-tab' : 'tab';
  if (s.action === 'open') return `Open console ${what} for ${s.record ?? ''}`;
  return `${s.action === 'switch' ? 'Switch to' : 'Close'} console ${what} "${s.label ?? ''}"`;
};
