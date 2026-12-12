import { describe, expect, it } from 'vitest';
import { UiDialogStepSchema } from '@saral/model';
import { describe as describeStep } from './schema';

describe('Handle Dialog schema', () => {
  it('validates and describes the step', () => {
    const s = UiDialogStepSchema.parse({ id: 's_1', type: 'ui.dialog' });
    expect(s.response).toBe('accept');
    expect(describeStep(s)).toBe('Accept the next dialog');
    expect(
      describeStep({ ...s, response: 'dismiss', expectedMessage: 'Delete this record?' }),
    ).toBe('Dismiss the next dialog "Delete this record?"');
  });
});
