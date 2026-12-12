import type { UiWindowStep } from '@saral/model';
export { UiWindowStepSchema as schema } from '@saral/model';

export const describe = (s: UiWindowStep): string =>
  ({
    main: 'Switch to the main window',
    newest: 'Switch to the newest window',
    close: 'Close the window',
    maximize: 'Maximize the window',
  })[s.action];
