import type { NavigateTarget, UiNavigateStep } from '@saral/model';
export { UiNavigateStepSchema as schema } from '@saral/model';

export function describeTarget(t: NavigateTarget): string {
  switch (t.kind) {
    case 'app':
      return `app ${t.app}`;
    case 'objectHome':
      return `${t.object} home`;
    case 'list':
      return `${t.object} list${t.filter ? ` (${t.filter})` : ''}`;
    case 'new':
      return `new ${t.object}${t.recordType ? ` (${t.recordType})` : ''}`;
    case 'record':
      return `${t.object} ${t.recordId} (${t.mode})`;
    case 'url':
      return t.url;
  }
}

export const describe = (s: UiNavigateStep): string => `Navigate to ${describeTarget(s.to)}`;
