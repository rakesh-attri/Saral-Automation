import { describe, expect, it } from 'vitest';
import { TestCaseSchema, UiPageMessageStepSchema, UiWindowStepSchema, applyOp } from '@saral/model';
import { stepUis } from '../ui';
import { describe as describeWindow } from './schema';
import { describe as describeMessage } from '../ui-page-message/schema';

describe('UI Window and Page Message schemas', () => {
  it('validate, describe and are in the Step Library', () => {
    const w = UiWindowStepSchema.parse({ id: 's_1', type: 'ui.window', action: 'newest' });
    expect(describeWindow(w)).toBe('Switch to the newest window');
    expect(() => UiWindowStepSchema.parse({ ...w, action: 'left' })).toThrow();
    const m = UiPageMessageStepSchema.parse({
      id: 's_2',
      type: 'ui.pageMessage',
      expected: 'saved',
    });
    expect(m).toMatchObject({ source: 'toast', op: 'contains', dismiss: false });
    expect(describeMessage(m)).toBe('Check Salesforce message: toast contains "saved"');
    expect(stepUis.map((u) => u.type)).toEqual(
      expect.arrayContaining(['ui.window', 'ui.pageMessage']),
    );
  });

  it('a window switch stays outside UI Page Contexts', () => {
    const test = TestCaseSchema.parse({
      id: 't_w',
      name: 'W',
      steps: [
        { id: 's_p', type: 'ui.pageContext', connection: 'A', page: { kind: 'sfHome' }, steps: [] },
      ],
    });
    expect(() =>
      applyOp(test, {
        kind: 'insert',
        step: UiWindowStepSchema.parse({ id: 's_w', type: 'ui.window', action: 'main' }),
        to: { refId: 's_p', position: 'inside' },
      }),
    ).toThrow(/Window steps cannot go inside/);
  });
});
