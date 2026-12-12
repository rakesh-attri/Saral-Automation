import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

const sw = (value: string) =>
  runSteps(
    [
      {
        id: 's_sw',
        type: 'switch',
        value: '{v}',
        steps: [
          {
            id: 's_c1',
            type: 'case',
            values: ['Open', 'New'],
            steps: [{ id: 's_1', type: 'setValues', values: [{ name: 'r', expr: 'fresh' }] }],
          },
          {
            id: 's_c2',
            type: 'case',
            values: ['Closed'],
            steps: [{ id: 's_2', type: 'setValues', values: [{ name: 'r', expr: 'done' }] }],
          },
          {
            id: 's_d',
            type: 'defaultCase',
            steps: [{ id: 's_3', type: 'setValues', values: [{ name: 'r', expr: 'other' }] }],
          },
        ],
      },
    ],
    { v: value },
  );

describe('Switch', () => {
  it('runs the first matching case, else the default', async () => {
    expect((await sw('New')).variables['r']).toBe('fresh');
    expect((await sw('Closed')).variables['r']).toBe('done');
    const other = await sw('Weird');
    expect(other.variables['r']).toBe('other');
    expect(other.steps[0]?.children.map((c) => c.status)).toEqual(['skipped', 'skipped', 'passed']);
  });
});
