import type { PageContext, UiOnScreenStep } from '@saral/model';
export { UiOnScreenStepSchema as schema } from '@saral/model';

export function describePage(p: PageContext): string {
  const what = p.object ?? p.page ?? p.app ?? p.kind;
  return p.mode ? `${what} · ${p.mode}` : `${what} (${p.kind})`;
}

export const describe = (s: UiOnScreenStep): string => `On screen ${describePage(s.page)}`;
