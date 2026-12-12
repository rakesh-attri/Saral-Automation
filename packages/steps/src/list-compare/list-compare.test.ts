import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';
import { compareLists } from './execute';

const exp = [
  { Id: '1', Name: 'Ada', Status: 'Open' },
  { Id: '2', Name: 'Bob', Status: 'Closed' },
];

describe('List Compare', () => {
  it('match: any order, keyed rows, ignored columns', () => {
    const act = [
      { Id: '2', Name: 'bob', Status: 'Closed', Extra: 'x' },
      { Id: '1', Name: 'Ada', Status: 'Open' },
    ];
    const o = { mode: 'match' as const, keyColumns: ['Id'], ignoreColumns: [], ignoreCase: true };
    expect(compareLists(exp, act, o)).toEqual([]);
    expect(compareLists(exp, act, { ...o, ignoreCase: false })).toEqual([
      'Row 2: name expected "Bob", actual "bob"',
    ]);
    expect(compareLists(exp, [act[1] ?? {}], o)).toEqual(['Row 2 (id=2) is missing']);
    expect(compareLists(exp, [...act, { Id: '3' }], o)).toEqual(['Unexpected row 3 (id=3)']);
  });
  it('compare: same order and length', () => {
    const o = { mode: 'compare' as const, keyColumns: [], ignoreColumns: ['Status'] };
    expect(compareLists(exp, [exp[1] ?? {}, exp[0] ?? {}], o)).toEqual([
      'Row 1: id expected "1", actual "2"',
      'Row 1: name expected "Ada", actual "Bob"',
      'Row 2: id expected "2", actual "1"',
      'Row 2: name expected "Bob", actual "Ada"',
    ]);
  });
  it('fails the step listing the differences; scalar lists work', async () => {
    const r = await runSteps(
      [
        { id: 's_ok', type: 'listCompare', expected: 'a;b', actual: '{list}' },
        { id: 's_no', type: 'listCompare', expected: 'a;c', actual: '{list}', mode: 'compare' },
      ],
      { list: ['b', 'a'] },
    );
    expect(r.steps[0]?.status).toBe('passed');
    expect(r.steps[1]?.error?.message).toBe(
      'List Compare: 2 differences\nRow 1: value expected "a", actual "b"\nRow 2: value expected "c", actual "a"',
    );
  });
});
