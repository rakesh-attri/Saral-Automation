import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';
import { filterLog } from './execute';

const LOG = [
  '62.0 APEX_CODE,FINEST',
  '10:00:00.1 (1)|USER_DEBUG|[1]|DEBUG|hello 42',
  '10:00:00.2 (2)|SYSTEM_METHOD_EXIT|[1]|System.debug',
].join('\n');

function fake(exec: object, flags: object[] = []) {
  const made: string[] = [];
  const destroyed: string[] = [];
  return {
    made,
    destroyed,
    api: {
      version: '62.0',
      identity: () => Promise.resolve({ user_id: '005U' }),
      query: () => Promise.resolve({ records: [{ Id: '07L1' }] }),
      request: () => Promise.resolve(LOG),
      tooling: {
        query: (q: string) =>
          Promise.resolve({ records: q.includes('TraceFlag') ? flags : [{ Id: '7dl1' }] }),
        sobject: (o: string) => ({
          create: () => {
            made.push(o);
            return Promise.resolve({ id: `${o}-1`, success: true });
          },
          destroy: (id: string) => {
            destroyed.push(id);
            return Promise.resolve({ success: true });
          },
        }),
        executeAnonymous: () => Promise.resolve(exec),
      },
    },
  };
}

describe('Apex Execute', () => {
  it('filters USER_DEBUG lines, all, or by regex', () => {
    expect(filterLog(LOG, 'userDebug')).toBe('hello 42');
    expect(filterLog(LOG, 'all')).toBe(LOG);
    expect(filterLog(LOG, 'SYSTEM_METHOD')).toMatch(/^10:00:00.2/);
  });
  it('runs the code, captures the log and removes its trace flag', async () => {
    const f = fake({ compiled: true, success: true });
    const r = await runSteps(
      [
        {
          id: 's_a',
          type: 'sf.apexExecute',
          connection: 'C',
          code: "System.debug('hello ' + 42);",
        },
      ],
      {},
      { api: f.api },
    );
    expect(r.status).toBe('passed');
    expect(r.steps[0]?.output).toEqual({ success: true, log: 'hello 42' });
    expect(f.made).toEqual(['TraceFlag']);
    expect(f.destroyed).toEqual(['TraceFlag-1']);
  });
  it('keeps an active trace flag of the user', async () => {
    const f = fake({ compiled: true, success: true }, [
      { Id: '7tf', ExpirationDate: new Date(Date.now() + 3_600_000).toISOString() },
    ]);
    await runSteps(
      [{ id: 's_a', type: 'sf.apexExecute', connection: 'C', code: 'x;' }],
      {},
      { api: f.api },
    );
    expect(f.made).toEqual([]);
    expect(f.destroyed).toEqual([]);
  });
  it('fails on compile and run errors', async () => {
    const c = await runSteps(
      [{ id: 's_a', type: 'sf.apexExecute', connection: 'C', code: 'x', captureLog: false }],
      {},
      {
        api: fake({ compiled: false, line: 1, column: 2, compileProblem: 'Unexpected token' }).api,
      },
    );
    expect(c.steps[0]?.error?.message).toBe(
      'Apex compile error (line 1, column 2): Unexpected token',
    );
    const e = await runSteps(
      [{ id: 's_a', type: 'sf.apexExecute', connection: 'C', code: 'x' }],
      {},
      {
        api: fake({
          compiled: true,
          success: false,
          exceptionMessage: 'System.NullPointerException',
        }).api,
      },
    );
    expect(e.steps[0]?.error?.message).toMatch(/^Apex error: System.NullPointerException/);
    expect(e.steps[0]?.logs).toContain('hello 42');
  });
});
