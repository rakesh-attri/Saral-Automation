import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

function fake(result: object) {
  const posts: unknown[] = [];
  return {
    posts,
    api: {
      version: '62.0',
      query: () => Promise.resolve({ records: [{ Id: '04i1' }] }),
      request: (req: { body: string }) => {
        posts.push(JSON.parse(req.body));
        return Promise.resolve([result]);
      },
    },
  };
}

describe('Approval', () => {
  it('submits a record', async () => {
    const f = fake({ success: true, instanceStatus: 'Pending' });
    const r = await runSteps(
      [
        {
          id: 's_a',
          type: 'sf.approval',
          connection: 'C',
          action: 'submit',
          recordId: '006X',
          comment: 'pls',
        },
      ],
      {},
      { api: f.api },
    );
    expect(r.steps[0]?.output).toBe('Pending');
    expect(f.posts).toEqual([
      { requests: [{ actionType: 'Submit', contextId: '006X', comments: 'pls' }] },
    ]);
  });
  it('approves the pending work item', async () => {
    const f = fake({ success: true, instanceStatus: 'Approved' });
    await runSteps(
      [{ id: 's_a', type: 'sf.approval', connection: 'C', action: 'approve', recordId: '006X' }],
      {},
      { api: f.api },
    );
    expect(f.posts).toEqual([{ requests: [{ actionType: 'Approve', contextId: '04i1' }] }]);
  });
  it('fails with the API errors', async () => {
    const f = fake({ success: false, errors: [{ message: 'No applicable approval process' }] });
    const r = await runSteps(
      [{ id: 's_a', type: 'sf.approval', connection: 'C', action: 'submit', recordId: '006X' }],
      {},
      { api: f.api },
    );
    expect(r.steps[0]?.error?.message).toMatch(/No applicable approval process/);
  });
});
