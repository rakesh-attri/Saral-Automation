import { describe, expect, it } from 'vitest';
import { TestCaseSchema } from './index';
import { variablesInScope } from './scope';

const test = TestCaseSchema.parse({
  id: 't_s',
  name: 'S',
  parameters: { leadName: 'Ann' },
  steps: [
    { id: 's_1', type: 'setValues', values: [{ name: 'early', expr: '1' }] },
    {
      id: 's_2',
      type: 'group',
      name: 'G',
      steps: [
        {
          id: 's_3',
          type: 'sf.query',
          connection: 'A',
          soql: 'SELECT Id FROM Lead',
          options: { saveTo: 'rows' },
        },
        { id: 's_4', type: 'assert', actual: '{rows}', op: 'notEmpty' },
      ],
    },
    { id: 's_5', type: 'setValues', values: [{ name: 'late', expr: '2' }] },
  ],
});

describe('variablesInScope', () => {
  it('lists parameters, built-ins and names stored before the step', () => {
    expect(variablesInScope(test, 's_4')).toEqual([
      'early',
      'LastRecordId',
      'leadName',
      'RecordId',
      'rows',
    ]);
    expect(variablesInScope(test, 's_1')).not.toContain('early');
    expect(variablesInScope(test, null)).toContain('late');
  });
});
