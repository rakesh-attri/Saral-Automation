import { describe, expect, it } from 'vitest';
import { UiConsoleTabStepSchema } from '@saral/model';
import { stepUis } from '../ui';
import { describe as describeStep } from './schema';

describe('Console Tab', () => {
  it('validates, describes and is in the Step Library', () => {
    const s = UiConsoleTabStepSchema.parse({
      id: 's_1',
      type: 'ui.consoleTab',
      connection: 'A',
      action: 'switch',
      label: 'Acme',
    });
    expect(s.subtab).toBe(false);
    expect(describeStep(s)).toBe('Switch to console tab "Acme"');
    expect(describeStep({ ...s, action: 'open', record: '{Id}', subtab: true })).toBe(
      'Open console sub-tab for {Id}',
    );
    expect(() =>
      UiConsoleTabStepSchema.parse({
        id: 's_1',
        type: 'ui.consoleTab',
        connection: 'A',
        action: 'open',
      }),
    ).toThrow(/needs a record/);
    expect(stepUis.find((u) => u.type === 'ui.consoleTab')?.title).toBe('Console Tab');
  });
});
