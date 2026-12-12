import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

const api = {
  sobject: (o: string) => ({
    retrieve: (id: string, opts: { fields?: string[] }) =>
      Promise.resolve({ attributes: { type: o }, Id: id, Status: 'Open', fields: opts.fields }),
  }),
};

describe('Salesforce Read', () => {
  it('reads a record and checks expected fields', async () => {
    const r = await runSteps(
      [
        {
          id: 's_r',
          type: 'sf.read',
          connection: 'C',
          object: 'Lead',
          recordId: '{id}',
          fields: ['Name'],
          expect: { status: 'Open' },
          options: { saveTo: 'lead' },
        },
      ],
      { id: '00Q1' },
      { api },
    );
    expect(r.status).toBe('passed');
    expect(r.variables['lead']).toEqual({ Id: '00Q1', Status: 'Open', fields: ['Name', 'status'] });
  });
  it('fails naming the field when a value differs', async () => {
    const r = await runSteps(
      [
        {
          id: 's_r',
          type: 'sf.read',
          connection: 'C',
          object: 'Lead',
          recordId: '00Q1',
          expect: { Status: 'Closed' },
        },
      ],
      {},
      { api },
    );
    expect(r.steps[0]?.error?.message).toBe('Lead.Status: expected "Open" to equal "Closed"');
  });
});
