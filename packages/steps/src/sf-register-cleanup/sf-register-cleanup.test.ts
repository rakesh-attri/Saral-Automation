import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

/** Fake API recording cleanup deletes. */
function fakeApi() {
  const deleted: string[][] = [];
  let n = 0;
  return {
    deleted,
    api: {
      version: '62.0',
      sobject: () => ({ create: () => Promise.resolve({ id: `001${++n}`, success: true }) }),
      request: (req: { method: string; url: string }) => {
        const ids = /ids=([^&]+)/.exec(req.url)?.[1]?.split(',') ?? [];
        deleted.push(ids);
        return Promise.resolve(ids.map((id) => ({ id, success: true })));
      },
    },
  };
}

describe('Cleanup', () => {
  it('deletes created and registered records in reverse order when the test ends', async () => {
    const f = fakeApi();
    const r = await runSteps(
      [
        { id: 's_c', type: 'sf.create', connection: 'C', object: 'Account', fields: { Name: 'a' } },
        { id: 's_r', type: 'sf.registerCleanup', connection: 'C', ids: 'uiId1;uiId2' },
        {
          id: 's_c2',
          type: 'sf.create',
          connection: 'C',
          object: 'Account',
          fields: { Name: 'b' },
        },
      ],
      {},
      { api: f.api },
    );
    expect(r.status).toBe('passed');
    expect(f.deleted).toEqual([['0012', 'uiId2', 'uiId1', '0011']]);
    expect(r.steps.at(-1)?.logs ?? []).toEqual(['created Account 0012']);
  });
  it('cleanup: off keeps the records', async () => {
    const f = fakeApi();
    await runSteps(
      [{ id: 's_c', type: 'sf.create', connection: 'C', object: 'Account', fields: { Name: 'a' } }],
      {},
      { api: f.api, test: { cleanup: 'off' } },
    );
    expect(f.deleted).toEqual([]);
  });
  it('runs after a failed step and per data row', async () => {
    const f = fakeApi();
    await runSteps(
      [
        {
          id: 's_c',
          type: 'sf.create',
          connection: 'C',
          object: 'Account',
          fields: { Name: '{N}' },
        },
        { id: 's_f', type: 'fail', message: 'x' },
      ],
      {},
      {
        api: f.api,
        test: { data: { file: 'data/a.csv' } },
        files: { 'data/a.csv': 'N\na\nb\n' },
      },
    );
    expect(f.deleted).toEqual([['0011'], ['0012']]);
  });
});
