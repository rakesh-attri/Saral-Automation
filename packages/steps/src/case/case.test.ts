import { describe, expect, it } from 'vitest';
import { CaseStepSchema } from '@saral/model';
import { describe as describeStep } from './schema';

describe('Case', () => {
  it('needs at least one value and describes them', () => {
    expect(() => CaseStepSchema.parse({ id: 's_c', type: 'case', values: [] })).toThrow();
    const c = CaseStepSchema.parse({ id: 's_c', type: 'case', values: ['A', '{x}'] });
    expect(describeStep(c)).toBe('Case A, {x}');
  });
});
