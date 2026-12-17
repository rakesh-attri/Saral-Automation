import type { UiCheckLayoutStep } from '@saral/model';
export { UiCheckLayoutStepSchema as schema } from '@saral/model';

export const describe = (s: UiCheckLayoutStep): string =>
  `Check page layout against ${
    s.source === 'file'
      ? (s.file ?? 'a baseline file')
      : s.source === 'variable'
        ? (s.variable ?? 'a variable')
        : s.lightningPage
          ? `the Lightning page ${s.lightningPage}`
          : 'metadata'
  }`;
