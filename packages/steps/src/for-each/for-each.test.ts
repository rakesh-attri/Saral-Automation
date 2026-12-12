import { describe, expect, it } from 'vitest';
import { flattenResults } from '@saral/engine';
import { runSteps } from '../test-util';

const append = (id: string, expr: string) => ({
  id,
  type: 'setValues',
  values: [{ name: 'seen', expr }],
});

describe('For Each', () => {
  it('runs once per list item with the item and index', async () => {
    const r = await runSteps(
      [
        { id: 's_v', type: 'setValues', values: [{ name: 'seen', expr: '' }] },
        {
          id: 's_f',
          type: 'forEach',
          over: { kind: 'list', expr: '{list}' },
          as: 'Lead',
          indexAs: 'i',
          steps: [append('s_a', '{seen}{i}:{Lead.Name};')],
        },
      ],
      { list: [{ Name: 'A' }, { Name: 'B' }] },
    );
    expect(r.status).toBe('passed');
    expect(r.variables['seen']).toBe('0:A;1:B;');
    expect(r.steps[1]?.output).toBe(2);
    expect(r.steps[1]?.children.map((c) => c.label)).toEqual([
      'Iteration 1: Lead = Name=A',
      'Iteration 2: Lead = Name=B',
    ]);
    expect(r.variables).not.toHaveProperty('Lead');
  });
  it('splits text on ; and runs zero times for an empty list', async () => {
    const r = await runSteps(
      [
        {
          id: 's_f',
          type: 'forEach',
          over: { kind: 'list', expr: 'a;b;c' },
          steps: [],
        },
        { id: 's_g', type: 'forEach', over: { kind: 'list', expr: '{none}' }, steps: [] },
      ],
      { none: [] },
    );
    expect(r.steps.map((s) => s.output)).toEqual([3, 0]);
  });
  it('Break ends the loop; steps after it in the iteration are skipped', async () => {
    const r = await runSteps(
      [
        { id: 's_v', type: 'setValues', values: [{ name: 'seen', expr: '' }] },
        {
          id: 's_f',
          type: 'forEach',
          over: { kind: 'list', expr: '{list}' },
          steps: [
            {
              id: 's_if',
              type: 'if',
              condition: '{Item = 3}',
              steps: [{ id: 's_b', type: 'break' }],
            },
            append('s_a', '{seen}{Item}'),
          ],
        },
      ],
      { list: [1, 2, 3, 4] },
    );
    expect(r.variables['seen']).toBe('12');
    expect(r.steps[1]?.output).toBe(3);
    expect(r.status).toBe('passed');
  });
  it('a failed iteration stops the loop (error mode skip) or not (continue)', async () => {
    const steps = [
      {
        id: 's_f',
        type: 'forEach',
        over: { kind: 'list', expr: '{list}' },
        steps: [{ id: 's_a', type: 'assert', actual: '{Item}', op: 'notEquals', expected: '2' }],
      },
    ];
    const skip = await runSteps(steps, { list: [1, 2, 3] });
    expect(skip.status).toBe('failed');
    expect(skip.steps[0]?.children.map((c) => c.status)).toEqual(['passed', 'failed']);
    const cont = await runSteps(steps, { list: [1, 2, 3] }, { test: { onError: 'continue' } });
    expect(cont.steps[0]?.children.map((c) => c.status)).toEqual(['passed', 'failed', 'passed']);
  });
  it('runs over data file rows with a filter', async () => {
    const r = await runSteps(
      [
        { id: 's_v', type: 'setValues', values: [{ name: 'seen', expr: '' }] },
        {
          id: 's_f',
          type: 'forEach',
          over: { kind: 'data', file: 'data/leads.csv', filter: '{Status = "Open"}' },
          as: 'Row',
          steps: [append('s_a', '{seen}{Row.LastName},')],
        },
      ],
      {},
      { files: { 'data/leads.csv': 'LastName,Status\nAda,Open\nBob,Closed\nCy,Open\n' } },
    );
    expect(r.variables['seen']).toBe('Ada,Cy,');
  });
  it('runs over SOQL rows', async () => {
    const api = {
      query: () =>
        Promise.resolve({
          records: [
            { attributes: {}, Id: '1' },
            { attributes: {}, Id: '2' },
          ],
        }),
    };
    const r = await runSteps(
      [
        { id: 's_v', type: 'setValues', values: [{ name: 'seen', expr: '' }] },
        {
          id: 's_f',
          type: 'forEach',
          over: { kind: 'query', connection: 'C', soql: 'SELECT Id FROM Lead' },
          steps: [append('s_a', '{seen}{Item.Id}')],
        },
      ],
      {},
      { api },
    );
    expect(r.variables['seen']).toBe('12');
    expect(flattenResults(r.steps).filter((s) => s.type === 'iteration')).toHaveLength(2);
  });
});
