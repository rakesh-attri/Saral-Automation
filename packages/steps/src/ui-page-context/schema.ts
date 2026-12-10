import type { PageContext, UiPageContextStep } from '@saral/model';
export { UiPageContextStepSchema as schema } from '@saral/model';

export function describePage(p: PageContext): string {
  const what = p.object ?? p.page ?? p.app ?? p.kind;
  return p.mode ? `${what} · ${p.mode}` : `${what} (${p.kind})`;
}

export const describe = (s: UiPageContextStep): string => `Page context ${describePage(s.page)}`;
