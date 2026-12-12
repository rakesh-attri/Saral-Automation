import { describe, expect, it } from 'vitest';
import { UiFillFieldsStepSchema } from '@saral/model';
import { runSteps } from '../test-util';
import { stepUis } from '../ui';

describe('Fill Fields', () => {
  it('defaults to the data row and needs a UI Page Context', async () => {
    const s = UiFillFieldsStepSchema.parse({ id: 's_f', type: 'ui.fillFields' });
    expect(s.row).toBe('{DataRow}');
    const r = await runSteps([{ id: 's_f', type: 'ui.fillFields', row: '{row}' }], {
      row: { A: 1 },
    });
    expect(r.steps[0]?.error?.message).toMatch(/inside a UI Page Context/);
    expect(stepUis.find((u) => u.type === 'ui.fillFields')?.category).toBe('UI');
  });
});
