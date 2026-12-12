import { describe, expect, it } from 'vitest';
import { PageContextSchema, UiCloseTabsStepSchema } from '@saral/model';
import { stepUis } from '../ui';
import { describe as describeStep } from './schema';

describe('Close Console Tabs and Console tab', () => {
  it('validate, describe and are in the Step Library', () => {
    const s = UiCloseTabsStepSchema.parse({ id: 's_1', type: 'ui.closeTabs', connection: 'A' });
    expect(s.scope).toBe('all');
    expect(describeStep(s)).toBe('Close console tabs');
    expect(describeStep({ ...s, scope: 'subtabs' })).toBe('Close console sub-tabs');
    expect(stepUis.find((u) => u.type === 'ui.closeTabs')?.title).toBe('Close Console Tabs');
    expect(
      PageContextSchema.parse({ kind: 'sfRecord', object: 'Account', consoleTab: 'subtab' })
        .consoleTab,
    ).toBe('subtab');
    expect(() => PageContextSchema.parse({ kind: 'sfHome', consoleTab: 'left' })).toThrow();
  });
});
