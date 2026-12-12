import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('Salesforce Update', () => {
  it('updates the fields of one record', async () => {
    const calls: unknown[] = [];
    const api = {
      sobject: () => ({
        update: (rec: unknown) => {
          calls.push(rec);
          return Promise.resolve({ id: '00Q1', success: true });
        },
      }),
    };
    const r = await runSteps(
      [
        {
          id: 's_u',
          type: 'sf.update',
          connection: 'C',
          object: 'Lead',
          recordId: '00Q1',
          fields: { Status: '{s}', NumberOfEmployees: '{5}' },
        },
      ],
      { s: 'Working' },
      { api },
    );
    expect(r.status).toBe('passed');
    expect(calls).toEqual([{ Id: '00Q1', Status: 'Working', NumberOfEmployees: 5 }]);
  });
  it('reports save errors', async () => {
    const api = {
      sobject: () => ({
        update: () =>
          Promise.resolve({ success: false, errors: [{ statusCode: 'X', message: 'bad' }] }),
      }),
    };
    const r = await runSteps(
      [
        {
          id: 's_u',
          type: 'sf.update',
          connection: 'C',
          object: 'Lead',
          recordId: 'a',
          fields: {},
        },
      ],
      {},
      { api },
    );
    expect(r.steps[0]?.error?.message).toBe('Update Lead a failed: X bad');
  });
});
