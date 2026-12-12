import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('Convert Lead', () => {
  it('uses the first converted status and registers the new records', async () => {
    const converts: unknown[] = [];
    const deleted: string[] = [];
    const api = {
      version: '62.0',
      query: () => Promise.resolve({ records: [{ MasterLabel: 'Closed - Converted' }] }),
      soap: {
        convertLead: (c: unknown) => {
          converts.push(c);
          return Promise.resolve({
            success: true,
            accountId: 'A',
            contactId: 'C',
            opportunityId: null,
            errors: [],
          });
        },
      },
      request: (req: { url: string }) => {
        deleted.push(/ids=([^&]+)/.exec(req.url)?.[1] ?? '');
        return Promise.resolve([]);
      },
    };
    const r = await runSteps(
      [
        {
          id: 's_cl',
          type: 'sf.convertLead',
          connection: 'C',
          leadId: '00Q1',
          createOpportunity: false,
          options: { saveTo: 'conv' },
        },
      ],
      {},
      { api },
    );
    expect(r.status).toBe('passed');
    expect(converts).toEqual([
      { leadId: '00Q1', convertedStatus: 'Closed - Converted', doNotCreateOpportunity: true },
    ]);
    expect(r.variables['conv']).toEqual({ accountId: 'A', contactId: 'C', opportunityId: null });
    expect(deleted).toEqual(['C,A']);
  });
});
