import type { UiCaptureLayoutStep } from '@saral/model';
export { UiCaptureLayoutStepSchema as schema } from '@saral/model';

export const describe = (s: UiCaptureLayoutStep): string =>
  `Capture page layout${s.file ? ` to ${s.file}` : ''}${s.options.saveTo ? ` → {${s.options.saveTo}}` : ''}`;
