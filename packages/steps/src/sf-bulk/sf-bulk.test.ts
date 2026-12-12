import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

function fake(failed: object[] = []) {
  const jobs: { operation: string; input: unknown }[] = [];
  const deleted: string[] = [];
  return {
    jobs,
    deleted,
    api: {
      version: '62.0',
      bulk2: {
        loadAndWaitForResults: (o: { operation: string; input: { Name?: string }[] }) => {
          jobs.push({ operation: o.operation, input: o.input });
          return Promise.resolve({
            successfulResults: o.input.map((_, i) => ({ sf__Id: `001${i}`, sf__Created: 'true' })),
            failedResults: failed,
            unprocessedRecords: [],
          });
        },
      },
      request: (req: { url: string }) => {
        deleted.push(/ids=([^&]+)/.exec(req.url)?.[1] ?? '');
        return Promise.resolve([]);
      },
    },
  };
}

describe('Bulk Load', () => {
  it('inserts records from a list variable and registers them for cleanup', async () => {
    const f = fake();
    const r = await runSteps(
      [
        {
          id: 's_b',
          type: 'sf.bulk',
          connection: 'C',
          object: 'Account',
          operation: 'insert',
          records: '{rows}',
        },
      ],
      { rows: [{ attributes: { type: 'Account' }, Name: 'a' }, { Name: 'b' }] },
      { api: f.api },
    );
    expect(r.status).toBe('passed');
    expect(f.jobs[0]).toEqual({ operation: 'insert', input: [{ Name: 'a' }, { Name: 'b' }] });
    expect(r.steps[0]?.output).toMatchObject({ ids: ['0010', '0011'] });
    expect(f.deleted).toEqual(['0011,0010']);
  });
  it('delete accepts ids; failures fail unless allowPartial', async () => {
    const f = fake([{ sf__Id: 'x', sf__Error: 'ENTITY_IS_DELETED' }]);
    const step = {
      id: 's_b',
      type: 'sf.bulk',
      connection: 'C',
      object: 'Account',
      operation: 'delete',
      records: 'a;b',
    };
    const r = await runSteps([step], {}, { api: f.api });
    expect(f.jobs[0]?.input).toEqual([{ Id: 'a' }, { Id: 'b' }]);
    expect(r.steps[0]?.error?.message).toMatch(/1 of 2 failed \(first: ENTITY_IS_DELETED\)/);
    const ok = await runSteps([{ ...step, allowPartial: true }], {}, { api: fake([{}]).api });
    expect(ok.status).toBe('passed');
  });
});
